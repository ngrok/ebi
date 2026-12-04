import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import react from "@vitejs/plugin-react";
import rsc from "@vitejs/plugin-rsc";
import { isRunnableDevEnvironment, loadEnv } from "vite";
import type { Plugin } from "vite";

import { EbiError, errors, setErrorCatalog } from "../core/errors.js";
import { assertAllowedOrigins } from "../core/origin.js";
import { clientPackageOptimizeDeps } from "./client-packages.js";
import type { build } from "../server/entry.rsc.js";

// Why: the plugin throws `EBI_QUERY_OFF` in the Vite process, and its message carries the fix.
setErrorCatalog(errors);

/**
 * The file of one of the package's modules. Why the extension check: the tests run this file from
 * `src`, where the modules are `.tsx`, and an app runs it from `dist`, where they are `.js`.
 */
/** The real path of a file, or the path itself when it does not exist. */
function realPath(file: string): string {
	try {
		return fs.realpathSync(file);
	} catch {
		return path.resolve(file);
	}
}

function packageFile(name: string): string {
	const extension = import.meta.filename.endsWith(".ts") ? ".tsx" : ".js";
	return path.join(import.meta.dirname, "..", `${name}${extension}`);
}

/** This package's `dist` (or `src` in the tests). */
const ownDirectory = path.join(import.meta.dirname, "..");

const ROUTES = "virtual:ebi/routes";
const APP_SERVER = "virtual:ebi/app-server";
const PPR = "virtual:ebi/ppr-manifest";
const PPR_FILE = "__ebi_ppr.js";
/** The browser runtime's stand-in for the boot chunk's file name. */
const BOOT_PLACEHOLDER = "__EBI_BOOT__";
const QUERY = "virtual:ebi/query";
const TANSTACK_QUERY = "@tanstack/react-query";
/** A React Query module, which needs the provider that the stub does not give. */
const REACT_QUERY_MODULE = /[\\/]@tanstack[\\/]react-query[\\/]/u;
/** The word that turns Query on. Why `\b`: `usePrefetch` is not a route `prefetch`. */
const PREFETCH = /\bprefetch\b/u;
/** A static import or re-export of a relative path: `from "./x"` or `import "./x"`. */
const RELATIVE_IMPORT =
	/(?:\bfrom|^\s*import)(?:\s|\/\*[\s\S]*?\*\/)*["'](?<specifier>\.\.?\/[^"']+)["']/gmu;
const SOURCE_SUFFIXES = ["", ".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];
const INDEX_FILES = ["/index.ts", "/index.tsx", "/index.js", "/index.jsx"];

/**
 * The file that a relative import names, as TypeScript and Vite resolve it: the path with a source
 * extension or an index file, and a `.js` path that names a `.ts` file.
 */
function resolveSource(base: string): string | undefined {
	const typed = base.replace(/\.(?<ext>[cm]?)js(?<x>x?)$/u, ".$<ext>ts$<x>");
	return [
		...SOURCE_SUFFIXES.map((suffix) => base + suffix),
		typed,
		...INDEX_FILES.map((index) => base + index),
	].find((candidate) => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile() === true);
}

/** Whether the app can import TanStack Query: it is an optional peer of ebi. */
function hasReactQuery(root: string): boolean {
	for (let directory = root; ; directory = path.dirname(directory)) {
		if (fs.existsSync(path.join(directory, "node_modules", "@tanstack", "react-query"))) {
			return true;
		}
		if (path.dirname(directory) === directory) {
			return false;
		}
	}
}

/**
 * The routes file and each app file that it imports statically, at any depth, under `root`. Why not
 * dynamic imports: they are the route modules, which can name a `Link` `prefetch` prop. Why only
 * under `root`: a package, and ebi itself, name `prefetch` in their own code.
 */
function routesSources(file: string, appRoot: string): Map<string, string> {
	// Why `path.resolve`: Vite gives the root with `/`, and on Windows a resolved path has `\\`.
	const root = path.resolve(appRoot);
	const sources = new Map<string, string>();
	const queue = [file];
	for (let next = queue.shift(); next != null; next = queue.shift()) {
		// Why the check: the routes file can be missing for a moment while an editor saves it.
		const text = fs.existsSync(next) ? fs.readFileSync(next, "utf8") : "";
		sources.set(next, text);
		for (const match of text.matchAll(RELATIVE_IMPORT)) {
			// Why the real path: a linked file imports from where it really is, as Vite resolves it.
			const base = path.resolve(path.dirname(realPath(next)), match.groups?.specifier ?? "");
			const found = resolveSource(base);
			if (
				found != null &&
				!sources.has(found) &&
				!queue.includes(found) &&
				found.startsWith(root + path.sep) &&
				!found.includes(`${path.sep}node_modules${path.sep}`)
			) {
				queue.push(found);
			}
		}
	}
	return sources;
}

/** Whether a module id is app code, not a package or ebi itself. */
function isAppModule(id: string): boolean {
	return !id.startsWith("\0") && !id.includes("/node_modules/") && !id.startsWith(ownDirectory);
}

/** The first app module that imports a module, through other modules too, or a package's name. */
function appImporter(
	context: {
		getModuleInfo: (
			id: string,
		) => { importers: readonly string[]; dynamicImporters: readonly string[] } | null;
	},
	id: string,
): string {
	const seen = new Set([id]);
	const queue = [id];
	for (let next = queue.shift(); next != null; next = queue.shift()) {
		const info = context.getModuleInfo(next);
		for (const importer of [...(info?.importers ?? []), ...(info?.dynamicImporters ?? [])]) {
			if (isAppModule(importer)) {
				return importer;
			}
			if (!seen.has(importer)) {
				seen.add(importer);
				queue.push(importer);
			}
		}
	}
	return "a package";
}
/** The window event that the routes module sends in development after the routes file changes. */
const ROUTES_EVENT = "ebi:routes";

/**
 * Why a text rewrite of the routes file: in each build, the route modules of the other side must not
 * reach the bundle. The rsc build keeps `server` imports and drops `client` imports; the ssr and
 * client builds do the opposite. `true` keeps the fact that the route has that module.
 */
const CLIENT_IMPORT = /client:\s*\(\)\s*=>\s*import\([^)]*\)/gu;
const SERVER_IMPORT = /server:\s*\(\)\s*=>\s*import\([^)]*\)/gu;

/**
 * The ssr environment's probes of `react` and its JSX runtimes. They record what only React can do in
 * the browser (`src/server/probe.ts`), so a page that needs none of it ships no React.
 */
const PROBE = "\0ebi:probe/";
const PROBED = new Set(["react", "react/jsx-runtime", "react/jsx-dev-runtime"]);
/**
 * Importers that keep the real `react`: React itself, and framework code whose effects only keep
 * data fresh (TanStack Query) or run the router (ebi). The boot mode covers those on its own.
 */
const UNPROBED =
	/[/\\]node_modules[/\\](?:react|react-dom|scheduler|@tanstack[/\\][^/\\]+|@vitejs[/\\]plugin-rsc|react-server-dom-[^/\\]+)[/\\]/u;
const packageRoot = path.join(import.meta.dirname, "..") + path.sep;

/**
 * The source of a probe module. `real` is the id that the app's import would have resolved to.
 */
async function probeModule(name: string, real: string): Promise<string> {
	const probe = JSON.stringify(packageFile("server/probe"));
	const source = JSON.stringify(real);
	if (name === "react") {
		// oxlint-disable-next-line typescript/no-unsafe-assignment -- the names of React's exports, read from the app's own React.
		const exports: Record<string, unknown> = await import(
			pathToFileURL(real.split("?")[0] ?? real).href
		);
		const wrapped = new Set([
			"useEffect",
			"useLayoutEffect",
			"useSyncExternalStore",
			"createElement",
			"default",
		]);
		const names = Object.keys(exports).filter(
			(exported) => !wrapped.has(exported) && /^[A-Za-z_$][\w$]*$/u.test(exported),
		);
		return [
			// Why the default export first: React is CommonJS, and its namespace can lack the named exports.
			`import * as N from ${source};`,
			"const R = N.default ?? N;",
			`import { markBoot, probeProps } from ${probe};`,
			...names.map((exported) => `export const ${exported} = R.${exported};`),
			"export function useEffect(effect, deps) { markBoot(3); return R.useEffect(effect, deps); }",
			"export function useLayoutEffect(effect, deps) { markBoot(3); return R.useLayoutEffect(effect, deps); }",
			"export function useSyncExternalStore(subscribe, client, server) { markBoot(2); return R.useSyncExternalStore(subscribe, client, server); }",
			`export function createElement(type, props, ...children) { if (typeof type === "string") probeProps(props); return R.createElement(type, props, ...children); }`,
			"export default { ...R, useEffect, useLayoutEffect, useSyncExternalStore, createElement };",
		].join("\n");
	}
	if (name === "react/jsx-dev-runtime") {
		return [
			`import * as M from ${source};`,
			"const J = M.default ?? M;",
			`import { probeProps } from ${probe};`,
			"export const Fragment = J.Fragment;",
			`export function jsxDEV(type, props, ...rest) { if (typeof type === "string") probeProps(props); return J.jsxDEV(type, props, ...rest); }`,
		].join("\n");
	}
	return [
		`import * as M from ${source};`,
		"const J = M.default ?? M;",
		`import { probeProps } from ${probe};`,
		"export const Fragment = J.Fragment;",
		`export function jsx(type, props, key) { if (typeof type === "string") probeProps(props); return J.jsx(type, props, key); }`,
		`export function jsxs(type, props, key) { if (typeof type === "string") probeProps(props); return J.jsxs(type, props, key); }`,
	].join("\n");
}

/** The server environments and their entries, which the dev server loads before the first request. */
const serverEntries = [
	["rsc", "server/entry.rsc"],
	["ssr", "server/entry.ssr"],
] as const;

/**
 * The ebi Vite plugin: plugin-rsc with ebi's entries, the route table as a virtual module, and the
 * build step that writes static pages, segment payloads, and PPR shells.
 *
 * `query` turns TanStack Query on or off. By default it is on only when the routes file declares a
 * route `prefetch`. When it is off, the browser loads no Query code, and app code that imports
 * `@tanstack/react-query` stops the build with `EBI_QUERY_OFF`.
 *
 * @example
 * plugins: [ebi({ routes: "./app/routes.ts" })]
 */
export function ebi({
	routes,
	outDir = "build",
	allowedActionOrigins = [],
	query,
}: {
	routes: string;
	outDir?: string;
	/** TanStack Query on or off. Default: on only when a route declares `prefetch`. */
	query?: boolean;
	/**
	 * `Origin` hosts besides the request's own that may run an action, such as `example.com` or
	 * `*.previews.example.com` (one label). Use it behind a proxy that changes the host.
	 */
	allowedActionOrigins?: readonly string[];
}): Plugin[] {
	assertAllowedOrigins(allowedActionOrigins);
	let routesFile = "";
	let bootChunk = "";
	let bootUrl = "";
	let segmentDirectory = "";
	// Why here and not in `configResolved`: a build resolves the config once for each environment, and
	// each environment must name the same directory.
	// Why 16 hex digits: the directory is cached as immutable, so two builds must not share one.
	const buildId = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
	let appRoot = "";
	/** The files that decide whether Query is on, from the last check. */
	let sources = new Set<string>();
	/**
	 * Whether Query is on. Why a text scan and not a load of the routes file: a load runs app code in
	 * the Vite process, with its side effects, and in a mode that is not the app's. A word `prefetch`
	 * in a comment turns Query on too, which costs bytes. When the scan misses a real `prefetch`, the
	 * build stops: `buildApp` checks the real route table. Why the package check: Query is an optional
	 * peer, and a site with no queries can leave it out.
	 */
	function queryOn(): boolean {
		if (query != null) {
			return query;
		}
		const found = routesSources(routesFile, appRoot);
		// Why keep earlier files: an editor can delete a file and write it again, and the new file
		// must still restart the server.
		sources = new Set([...sources, ...[...found.keys()].flatMap((file) => [file, realPath(file)])]);
		return [...found.values()].some((text) => PREFETCH.test(text)) && hasReactQuery(appRoot);
	}
	let withQuery = true;
	return [
		{
			// Why first: Vite's own resolver would otherwise resolve `react` before this plugin sees it.
			name: "ebi:probe",
			enforce: "pre",
			// Why only the build: in development, each page boots React, so HMR keeps client state. The
			// probe's wrapper of `react` also met the dev optimizer's second copy of React.
			apply: "build",
			applyToEnvironment: (environment) => environment.name === "ssr",
			async resolveId(id, importer) {
				if (
					!PROBED.has(id) ||
					importer == null ||
					importer.startsWith(PROBE) ||
					importer.startsWith(packageRoot) ||
					UNPROBED.test(importer)
				) {
					return null;
				}
				const real = await this.resolve(id, importer, { skipSelf: true });
				return real == null ? null : `${PROBE}${id}?${real.id}`;
			},
			async load(id) {
				if (!id.startsWith(PROBE)) {
					return null;
				}
				const rest = id.slice(PROBE.length);
				const split = rest.indexOf("?");
				return probeModule(rest.slice(0, split), rest.slice(split + 1));
			},
		},
		{
			name: "ebi",
			config: (userConfig, { command }) => {
				// Why: the server builds bundle React, which picks its build from `NODE_ENV` when it runs. A
				// server started with no `NODE_ENV` would send a development payload that the production
				// client rejects. A build is for production, so the server builds say so.
				const define =
					command === "build" ? { "process.env.NODE_ENV": JSON.stringify("production") } : {};
				// Why: the server build runs with no install, as on the Vercel function, and app-server copies
				// only the external packages of the ssr build. So the rsc build bundles each package, unless
				// the app sets `noExternal`. A package in the rsc `external` list, such as one that reads a
				// file next to its own module, goes into the ssr list too, so app-server copies it.
				const rscResolve = userConfig.environments?.rsc?.resolve;
				const bundleAll =
					command === "build" && rscResolve?.noExternal == null && rscResolve?.external !== true;
				const rscExternal = Array.isArray(rscResolve?.external) ? rscResolve.external : [];
				return {
					resolve: { alias: { "react-router": packageFile("compat/react-router") } },
					environments: {
						client: {
							build: { outDir: `${outDir}/client` },
							// Only `vite dev` uses the prebundle, so a build skips the scan of the dependencies.
							...(command === "serve" && {
								optimizeDeps: clientPackageOptimizeDeps(path.resolve(userConfig.root ?? ".")),
							}),
						},
						// Why rsc inside ssr: app-server's entry is in the ssr build, and a host such as
						// `vercel()` deploys the directory of that entry. It must hold the rsc build too.
						rsc: {
							define,
							...(bundleAll && { resolve: { noExternal: true } }),
							build: { outDir: `${outDir}/server/rsc` },
						},
						ssr: {
							define,
							...(rscExternal.length > 0 && { resolve: { external: rscExternal } }),
							build: { outDir: `${outDir}/server` },
						},
					},
				};
			},
			configResolved(config) {
				appRoot = config.root;
				routesFile = path.resolve(config.root, routes);
				// Why: a prerender runs loaders in this process, and a loader reads the deployment's values
				// from `process.env`. Without the `.env` files, a static page drops what they configure.
				// A value that the environment already sets wins.
				for (const [name, value] of Object.entries(loadEnv(config.mode, config.envDir, ""))) {
					process.env[name] ??= value;
				}
				// Why the assets directory and a build ID: each host serves it with an immutable cache, and
				// Vercel puts it on its CDN, so a segment file never reaches the server. A new build gets a
				// new directory, so a deploy never serves a segment of an earlier build.
				// Why app-server's rule: it sends this path with an immutable cache, and `vercel()` puts it on
				// the CDN. It maps the root (`""` or `"."`) to `/assets/`.
				const assetsDir = config.environments.client?.build.assetsDir ?? config.build.assetsDir;
				const assetsPath = path.posix.normalize(`/${assetsDir.replaceAll("\\", "/")}/`);
				// Why: the ssr chunks go in `server/<assetsDir>/`, and plugin-rsc puts the rsc build in
				// `server/rsc/` after the ssr build, so it would delete them.
				if (assetsPath.startsWith("/rsc/")) {
					throw new EbiError({ code: "EBI_ASSETS_DIR", detail: JSON.stringify(assetsDir) });
				}
				segmentDirectory = `${assetsPath === "/" ? "/assets/" : assetsPath}ebi/${config.command === "build" ? buildId : "dev"}/`;
				withQuery = queryOn();
			},
			// Why: the first request loads React's server code in the rsc and ssr environments, which
			// takes about a second. The server loads it as soon as it listens, so the first page a person
			// opens is fast. Why clear the cache after an error: the module runner keeps a failed module, so
			// a passing failure, such as a database that is not up yet, would fail each request.
			configureServer(server) {
				// Why a restart: the first route `prefetch`, or the removal of the last one, changes which
				// module `virtual:ebi/query` is, and each environment has already loaded it. Why each event
				// and the real path: an editor can save by a delete and a new file, and a file can be a
				// link. Why a check at once and when the watcher is ready: a save during the last restart,
				// or before the watcher starts, sends no event here. The scan reads only files, so the
				// same files give the same answer, and the checks cannot restart in a loop.
				function check(): void {
					if (queryOn() !== withQuery) {
						void server.restart();
					}
				}
				server.watcher.on("all", (_event, file) => {
					if (sources.has(path.resolve(file)) || sources.has(realPath(file))) {
						check();
					}
				});
				check();
				server.watcher.once("ready", check);
				server.httpServer?.once("listening", () => {
					for (const [name, entry] of serverEntries) {
						const environment = server.environments[name];
						if (environment != null && isRunnableDevEnvironment(environment)) {
							environment.runner.import(packageFile(entry)).catch(() => {
								// Why not `clearCache()`: it also clears the HMR data of the module hot contexts that
								// the runner keeps, so `import.meta.hot.data` of a module that loads again is undefined.
								environment.runner.evaluatedModules.clear();
							});
						}
					}
				});
			},
			// Why: plugin-rsc reads each `"use client"` directive before the bundler does, so the bundler's
			// warning that it may drop the directive does not apply.
			onLog(_level, log) {
				return !(log.code === "MODULE_LEVEL_DIRECTIVE" && log.message.includes('"use client"'));
			},
			resolveId(id) {
				if (id === ROUTES || id === APP_SERVER || id === QUERY) {
					return `\0${id}`;
				}
				if (id === PPR) {
					// The build writes the manifest after the bundle, so the bundle imports it as a sidecar file.
					return this.environment.mode === "build" ? { id, external: true } : `\0${PPR}`;
				}
				return null;
			},
			load(id) {
				if (id === `\0${ROUTES}`) {
					const file = JSON.stringify(routesFile);
					const lines = [
						`import * as app from ${file};`,
						`export const segmentDirectory = ${JSON.stringify(segmentDirectory)};`,
						`export const allowedActionOrigins = ${JSON.stringify(allowedActionOrigins)};`,
					];
					if (this.environment.name !== "client" || this.environment.mode !== "dev") {
						return [...lines, "export default app.default;"].join("\n");
					}
					// Why: an edit to the routes file swaps the table in place and tells the router, so the
					// page keeps its client state instead of a reload.
					return [
						...lines,
						"const routes = [...app.default];",
						"export default routes;",
						`import.meta.hot.accept(${file}, (next) => {`,
						"\tif (next == null) return;",
						"\troutes.splice(0, routes.length, ...next.default);",
						`\tdispatchEvent(new Event(${JSON.stringify(ROUTES_EVENT)}));`,
						"});",
					].join("\n");
				}
				if (id === `\0${APP_SERVER}`) {
					// Why `loadModule` for each request: app-server's entry runs in the ssr environment, and
					// the handler in the rsc environment. In development, each call gets the module after HMR.
					return [
						`const rsc = () => import.meta.viteRsc.loadModule("rsc", "index");`,
						"export default { fetch: async (request, context) => (await rsc()).default.fetch(request, context) };",
						"export const prerenderedPaths = import.meta.env.DEV ? undefined : await (await rsc()).prerenderedPaths();",
					].join("\n");
				}
				if (id === `\0${QUERY}`) {
					const from = withQuery ? TANSTACK_QUERY : packageFile("query/off");
					if (withQuery && this.environment.name === "ssr") {
						// Why: a query that a client component runs during the render, such as with
						// `useSuspenseQuery`, refetches on focus in the browser. The page must boot React on wake.
						// The probe does not see it, because TanStack Query keeps the real `react` (UNPROBED).
						return [
							`import { QueryClient as Base } from ${JSON.stringify(from)};`,
							`import { markBoot } from ${JSON.stringify(packageFile("server/probe"))};`,
							`export { QueryClientProvider, useQueryClient } from ${JSON.stringify(from)};`,
							"export class QueryClient extends Base {",
							"\tconstructor(config) {",
							"\t\tsuper(config);",
							"\t\tconst cache = this.getQueryCache();",
							"\t\tconst build = cache.build.bind(cache);",
							"\t\tcache.build = (...args) => { markBoot(1); return build(...args); };",
							"\t}",
							"}",
						].join("\n");
					}
					return `export { QueryClient, QueryClientProvider, useQueryClient } from ${JSON.stringify(from)};`;
				}
				return id === `\0${PPR}` ? "export default {}" : null;
			},
			transform(code, id) {
				// In development, the boot import is the module's file on the dev server.
				if (this.environment.mode === "dev" && code.includes(BOOT_PLACEHOLDER)) {
					return code.replaceAll(BOOT_PLACEHOLDER, `/@fs${packageFile("client/boot")}`);
				}
				if (id !== routesFile) {
					return null;
				}
				return this.environment.name === "rsc"
					? code.replaceAll(CLIENT_IMPORT, "client: true")
					: code.replaceAll(SERVER_IMPORT, "server: true");
			},
			buildStart() {
				if (this.environment.name === "client" && this.environment.mode === "build") {
					bootChunk = this.emitFile({ type: "chunk", id: packageFile("client/boot") });
				}
			},
			renderChunk(code, chunk) {
				if (!code.includes(PPR)) {
					return null;
				}
				const relative = path.posix.relative(path.posix.dirname(chunk.fileName), PPR_FILE);
				return {
					code: code.replaceAll(PPR, relative.startsWith(".") ? relative : `./${relative}`),
				};
			},
			// Why after the bundle: the boot chunk's file name is known only now. The ssr build runs after
			// the client build, so the ssr entry gets the same URL for its head.
			generateBundle(_options, bundle) {
				if (this.environment.name === "client" && bootChunk !== "") {
					bootUrl = this.environment.config.base + this.getFileName(bootChunk);
				}
				if (bootUrl === "") {
					return;
				}
				for (const chunk of Object.values(bundle)) {
					if (chunk.type === "chunk" && chunk.code.includes(BOOT_PLACEHOLDER)) {
						chunk.code = chunk.code.replaceAll(BOOT_PLACEHOLDER, bootUrl);
					}
				}
			},
			buildApp: {
				order: "post",
				async handler(builder) {
					const root = path.resolve(builder.config.root, outDir);
					const sidecar = path.join(root, "server", "rsc", PPR_FILE);
					fs.writeFileSync(sidecar, "export default {}\n");
					// oxlint-disable-next-line typescript/no-unsafe-assignment -- `import()` of a built file has no type; it is this package's rsc entry.
					const entry: { build: typeof build } = await import(
						pathToFileURL(path.join(root, "server", "rsc", "index.js")).href
					);
					const { files, ppr, prefetch } = await entry.build();
					// Why: the text scan can miss a `prefetch`, such as one from a file that an alias names. A
					// page that prefetches needs Query, so the build stops instead of shipping the stub.
					if (prefetch && !withQuery) {
						throw new EbiError({
							code: "EBI_QUERY_OFF",
							detail: "a route declares `prefetch`, and Query is off",
						});
					}
					for (const file of files) {
						const out = path.join(root, "client", file.path);
						fs.mkdirSync(path.dirname(out), { recursive: true });
						fs.writeFileSync(out, file.data);
						builder.config.logger.info(`[ebi] ${file.log}`);
					}
					fs.writeFileSync(sidecar, `export default ${JSON.stringify(ppr)}\n`);
					builder.config.logger.info(`[ebi] ppr shells: ${Object.keys(ppr).join(", ") || "none"}`);
				},
			},
		},
		{
			// Why `pre`: in dev, Vite resolves a pre-bundled dependency before a normal plugin sees it.
			// Why only app imports in the two environments that run the router: a package can import Query
			// for code that the app never runs, and the dependency scan reads files that never load.
			name: "ebi:query-off",
			enforce: "pre",
			resolveId(id, importer, options) {
				if (
					id === TANSTACK_QUERY &&
					!withQuery &&
					(this.environment.name === "client" || this.environment.name === "ssr") &&
					this.environment.mode === "dev" &&
					// Why `Reflect.get`: the dependency scan passes `scan: true`, which Vite does not type.
					Reflect.get(options, "scan") !== true &&
					importer != null &&
					isAppModule(importer)
				) {
					throw new EbiError({ code: "EBI_QUERY_OFF", detail: `imported by ${importer}` });
				}
				return null;
			},
			// Why after the bundle: only code that the bundle keeps needs Query. Why any React Query module,
			// through a package or a dynamic import too: it needs a provider, and the stub has none. Why
			// not query-core: a cache with no React needs no provider.
			// Why `isWrite`: plugin-rsc scans the ssr graph in a build that writes nothing first, and its
			// scan keeps imports that the real build drops.
			generateBundle(_options, bundle, isWrite) {
				if (
					withQuery ||
					!isWrite ||
					(this.environment.name !== "client" && this.environment.name !== "ssr")
				) {
					return;
				}
				const chunks = Object.values(bundle).filter((item) => item.type === "chunk");
				const kept = chunks
					.flatMap((chunk) => chunk.moduleIds)
					.find((id) => REACT_QUERY_MODULE.test(id));
				// An external import of React Query stays in the chunk's imports, not its modules.
				const external = [
					...chunks.flatMap((chunk) => chunk.imports),
					...chunks.flatMap((chunk) => chunk.dynamicImports),
				].find((id) => id === TANSTACK_QUERY || id.startsWith(`${TANSTACK_QUERY}/`));
				if (kept == null && external == null) {
					return;
				}
				throw new EbiError({
					code: "EBI_QUERY_OFF",
					detail: `imported by ${kept == null ? "the app, as an external" : appImporter(this, kept)}`,
				});
			},
		},
		...rsc({
			entries: {
				client: packageFile("client/entry.browser"),
				rsc: packageFile(serverEntries[0][1]),
				ssr: packageFile(serverEntries[1][1]),
			},
		}),
		// Why: React Fast Refresh. An edit to a client component keeps its state instead of reloading the page.
		...react(),
	];
}
