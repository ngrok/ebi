import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import react from "@vitejs/plugin-react";
import rsc from "@vitejs/plugin-rsc";
import { isRunnableDevEnvironment, loadEnv, runnerImport } from "vite";
import type { Plugin, ResolvedConfig } from "vite";

import { EbiError, errors, setErrorCatalog } from "../core/errors.js";
import { assertAllowedOrigins } from "../core/origin.js";
import type { RouteDef } from "../core/routes.js";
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
const QUERY = "virtual:ebi/query";
const TANSTACK_QUERY = "@tanstack/react-query";
/** A TanStack Query module in the bundle. */
const QUERY_MODULE = /[\\/]@tanstack[\\/](?:react-query|query-core)[\\/]/u;

/** Whether a route in the table, at any depth, declares `prefetch`. */
function declaresPrefetch(table: readonly RouteDef[]): boolean {
	return table.some((item) => item.prefetch != null || declaresPrefetch(item.children ?? []));
}

/**
 * Whether the routes file declares a route `prefetch`. Why load it and not read its text: a route
 * can take its options from another module, and a comment can name `prefetch`. Route modules do not
 * load. When the file does not load, Query stays on, because that is always correct.
 */
async function routesDeclarePrefetch(file: string, config: ResolvedConfig): Promise<boolean> {
	// Why: `runnerImport` sets `NODE_ENV`, and the build reads it after this.
	const nodeEnv = process.env.NODE_ENV;
	try {
		const { module } = await runnerImport<{ default: RouteDef[] }>(file, {
			configFile: false,
			root: config.root,
			logLevel: "silent",
			resolve: { alias: config.resolve.alias },
		});
		return declaresPrefetch(module.default);
	} catch {
		return true;
	} finally {
		if (nodeEnv == null) {
			delete process.env.NODE_ENV;
		} else {
			process.env.NODE_ENV = nodeEnv;
		}
	}
}

/** Whether a module id is app code, not a package or ebi itself. */
function isAppModule(id: string): boolean {
	return !id.startsWith("\0") && !id.includes("/node_modules/") && !id.startsWith(ownDirectory);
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
	let segmentDirectory = "";
	// Why here and not in `configResolved`: a build resolves the config once for each environment, and
	// each environment must name the same directory.
	// Why 16 hex digits: the directory is cached as immutable, so two builds must not share one.
	const buildId = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
	let config: ResolvedConfig | undefined;
	/** Whether Query is on. Throws when `query: false` meets a route `prefetch`, which needs Query. */
	async function queryOn(): Promise<boolean> {
		if (query === true || config == null) {
			return true;
		}
		const prefetch = await routesDeclarePrefetch(routesFile, config);
		if (query === false && prefetch) {
			throw new EbiError({
				code: "EBI_QUERY_OFF",
				detail: "`query: false`, but a route declares `prefetch`",
			});
		}
		return prefetch;
	}
	let withQuery = true;
	return [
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
						client: { build: { outDir: `${outDir}/client` } },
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
			async configResolved(resolved) {
				config = resolved;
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
				withQuery = await queryOn();
			},
			// Why: the first request loads React's server code in the rsc and ssr environments, which
			// takes about a second. The server loads it as soon as it listens, so the first page a person
			// opens is fast. Why clear the cache after an error: the module runner keeps a failed module, so
			// a passing failure, such as a database that is not up yet, would fail each request.
			configureServer(server) {
				// Why a restart: the first route `prefetch`, or the removal of the last one, changes which
				// module `virtual:ebi/query` is, and each environment has already loaded it. Why each event
				// and the real path: an editor can save by a delete and a new file, and the routes file can
				// be a link. Why a check at once: a save during the last restart has no event here.
				const own = new Set([routesFile, realPath(routesFile)]);
				async function check(): Promise<void> {
					if ((await queryOn().catch(() => withQuery)) !== withQuery) {
						await server.restart();
					}
				}
				server.watcher.on("all", (_event, file) => {
					if (own.has(path.resolve(file)) || own.has(realPath(file))) {
						void check();
					}
				});
				void check();
				// Why again: a save before the watcher is ready sends no event.
				server.watcher.once("ready", () => {
					void check();
				});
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
					return `export { QueryClient, QueryClientProvider, useQueryClient } from ${JSON.stringify(from)};`;
				}
				return id === `\0${PPR}` ? "export default {}" : null;
			},
			transform(code, id) {
				if (id !== routesFile) {
					return null;
				}
				return this.environment.name === "rsc"
					? code.replaceAll(CLIENT_IMPORT, "client: true")
					: code.replaceAll(SERVER_IMPORT, "server: true");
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
					const { files, ppr } = await entry.build();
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
			// Why after the bundle: only code that the bundle keeps needs Query. A Query module in it,
			// through a package too, has no provider, so the build stops with the app module that needs it.
			generateBundle(_options, bundle) {
				if (withQuery || (this.environment.name !== "client" && this.environment.name !== "ssr")) {
					return;
				}
				const ids = Object.values(bundle).flatMap((item) =>
					item.type === "chunk" ? item.moduleIds : [],
				);
				for (const id of ids.filter((item) => QUERY_MODULE.test(item))) {
					const seen = new Set<string>();
					const queue = [id];
					for (let next = queue.shift(); next != null; next = queue.shift()) {
						for (const importer of this.getModuleInfo(next)?.importers ?? []) {
							if (isAppModule(importer)) {
								throw new EbiError({ code: "EBI_QUERY_OFF", detail: `imported by ${importer}` });
							}
							if (!seen.has(importer)) {
								seen.add(importer);
								queue.push(importer);
							}
						}
					}
				}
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
