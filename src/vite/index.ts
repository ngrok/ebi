import { createHash } from "node:crypto";
import fs from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { Worker } from "node:worker_threads";

import react from "@vitejs/plugin-react";
import rsc from "@vitejs/plugin-rsc";
import { isRunnableDevEnvironment, loadEnv, normalizePath } from "vite";
import type { ErrorPayload, Plugin } from "vite";

import { EbiError, errors, overlayMessage, setErrorCatalog } from "../core/errors.js";
import { assertAllowedOrigins } from "../core/origin.js";
import { clientPackageOptimizeDeps } from "./client-packages.js";
import type { build } from "../server/entry.rsc.js";
import type { Preloads } from "../core/routes.js";
import { splitPrefetch } from "./prefetch-chunk.js";
import { assetUrls, preloadsOf } from "./preloads.js";
import type { RouteModules } from "./preloads.js";
import { clientRouteModules, dropRouteImports, moduleExports } from "./route-imports.js";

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

/** A file of this package: `dist/<name>.js`, or `src/<name>` with `sourceExtension` in the tests. */
function packageFile(name: string, sourceExtension: ".ts" | ".tsx" = ".tsx"): string {
	const extension = import.meta.filename.endsWith(".ts") ? sourceExtension : ".js";
	return path.join(import.meta.dirname, "..", `${name}${extension}`);
}

/** This package's `dist` (or `src` in the tests). */
const ownDirectory = path.join(import.meta.dirname, "..");

/**
 * Whether a module is a file of this package's `dist` (or `src`). Why a miss is safe: the rewrite
 * drops the other side's imports in any case, and only skips the form check of that call.
 */
function isOwnFile(id: string): boolean {
	// Why the real path: pnpm links the package, and `resolve.preserveSymlinks` keeps the link.
	const relative = path.relative(ownDirectory, realPath(id.replace(/\?.*$/su, "")));
	return (
		!relative.startsWith("..") &&
		!path.isAbsolute(relative) &&
		!relative.toLowerCase().split(/[/\\]/u).includes("node_modules")
	);
}

const ROUTES = "virtual:ebi/routes";
const APP_SERVER = "virtual:ebi/app-server";
/** The plugin that `app-server start` adds to the Vite config. */
const APP_SERVER_START = "@ngrok/app-server:http-server";
const PPR = "virtual:ebi/ppr-manifest";
/**
 * The query of a chunk that holds one route's `prefetch`, after the path of the routes file. Why a
 * hash of its code: a new body gets a new id, so a browser or Vite's cache never keeps an old one.
 */
const PREFETCH_CHUNK = /\?ebi-prefetch=(?<hash>[\da-f]{16})$/u;
const PPR_FILE = "__ebi_ppr.js";
/** The client build's files that a document preloads. The ssr entry imports it. */
const PRELOADS = "virtual:ebi/preloads";
const PRELOADS_FILE = "__ebi_preloads.js";
const NO_PRELOADS: Preloads = { entry: [], routes: {} };
/** Each module that the build writes after the bundles, with its file beside the server entry. */
const SIDECARS = [
	[PPR, PPR_FILE],
	[PRELOADS, PRELOADS_FILE],
] as const;
const QUERY = "virtual:ebi/query";
const TANSTACK_QUERY = "@tanstack/react-query";
/** The dev warning for an app's Query client whose default `staleTime` is 0. */
const STALE_TIME_WARNING =
	"[ebi] The default `staleTime` of the Query client from `ebi({ query: { client } })` is 0. A prefetched or server-sent query with no `staleTime` of its own is stale at once, so its page fetches it again on mount. Set `defaultOptions.queries.staleTime`, such as 30_000.";
/** A React Query module, which needs the provider that the stub does not give. */
const REACT_QUERY_MODULE = /[\\/]@tanstack[\\/]react-query[\\/]/u;
/**
 * An import or a `require` of the React Compiler runtime. Compiler targets 17 and 18 import
 * `react-compiler-runtime`.
 * Vite dev rewrites the specifier to a file, such as `/node_modules/react/compiler-runtime.js?v=1`, or
 * a pre-bundled `react_compiler-runtime.js`.
 */
const COMPILER_RUNTIME =
	/(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'][^"'\n]*react[\\/_-]compiler-runtime(?:\.[cm]?js)?(?:\?[^"'\n]*)?["']/u;
/** The word that turns Query on. Why `\b`: `usePrefetch` is not a route `prefetch`. */
const PREFETCH = /\bprefetch\b/u;
/** The option that makes a route `dynamic`. The build checks the real route table too. */
const DYNAMIC = /\bdynamic\s*:\s*true\b/u;
/**
 * A quoted string or a comment. Why: `dynamic: true` in a comment or a string must not ship the hole
 * code (see `withDynamic`). A template literal stays: it can hold code.
 */
const COMMENT_OR_STRING = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu;
/**
 * How long after a watcher event the plugin reads the files that turn Query on. Why 20 ms: the
 * watcher drops the events of a file for 5 ms after one, and a restart takes about a second.
 */
const SAVE_SETTLES_MS = 20;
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
		// Why: TypeScript and Vite also resolve a `.js` path to a `.tsx` file.
		base.replace(/\.js$/u, ".tsx"),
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

/** The text of a module's file, or `undefined` for a module with no file, such as a virtual one. */
function readSource(id: string): string | undefined {
	try {
		return fs.readFileSync(id.split("?")[0] ?? id, "utf8");
	} catch {
		return undefined;
	}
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

/** The server environments and their entries, which the dev server loads before the first request. */
const serverEntries = [
	["rsc", "server/entry.rsc"],
	["ssr", "server/entry.ssr"],
] as const;

/** The fields of a Rollup or Vite error that Vite's overlay shows. */
type ViteErrorFields = {
	message?: unknown;
	stack?: unknown;
	id?: string;
	frame?: string;
	plugin?: string;
	pluginCode?: string;
	loc?: { file?: string; line: number; column: number };
};

/** An error in the shape of Vite's overlay payload, as Vite's own error middleware sends it. */
function viteError(error: unknown): ErrorPayload["err"] {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each field is optional, and Vite's overlay reads only these.
	const fields = (typeof error === "object" && error != null ? error : {}) as ViteErrorFields;
	// Why the fields and not `instanceof Error`: Vite passes a Rollup diagnostic, such as one from
	// `this.error({ message })`, as a plain object.
	const message = typeof fields.message === "string" ? fields.message : String(error);
	return {
		message: overlayMessage(stripVTControlCharacters(message)),
		stack: stripVTControlCharacters(typeof fields.stack === "string" ? fields.stack : ""),
		frame: stripVTControlCharacters(fields.frame ?? ""),
		...(fields.id != null && { id: fields.id }),
		...(fields.plugin != null && { plugin: fields.plugin }),
		...(fields.pluginCode != null && { pluginCode: fields.pluginCode }),
		...(fields.loc != null && { loc: fields.loc }),
	};
}

/**
 * Runs the `build` export of the rsc entry at `entry` in a worker thread. Why a worker: Node keeps
 * each module it imports for the life of the process, by URL. A second build in one process, such
 * as a test or a script that builds two apps, would get the first build's module and prerender the
 * first build's route table. A worker has its own module cache, so each build loads its own files.
 */
/** The build manifest of `@ngrok/app-server` in the client build. */
const APP_SERVER_MANIFEST = ".app-server.json";

/**
 * Puts the routes' `headers` of each static page in app-server's build manifest, which its
 * server and its Vercel output serve with the file. Why only with app-server's plugin: with no
 * app-server, no host reads it, and a file of that name is someone else's. A header that app-server captured for a path stays, unless the
 * route names it too.
 */
function writeHostHeaders(
	client: string,
	{
		headers,
		withAppServer,
	}: { headers: Record<string, Record<string, string>>; withAppServer: boolean },
): void {
	const file = path.join(client, APP_SERVER_MANIFEST);
	if (Object.keys(headers).length === 0 || !withAppServer || !fs.existsSync(file)) {
		return;
	}
	const manifest: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
	if (typeof manifest !== "object" || manifest == null) {
		return;
	}
	const own: unknown = Reflect.get(manifest, "headers");
	const recorded: Record<string, Record<string, string>> = typeof own === "object" && own != null
		? { ...own }
		: {};
	for (const [page, values] of Object.entries(headers)) {
		const merged = { ...recorded[page], ...values };
		// Why: the host serves the file to each visitor, so a cookie in it goes to each one.
		if (Object.keys(merged).some((name) => name.toLowerCase() === "set-cookie")) {
			throw new EbiError({ code: "EBI_PRERENDER_SET_COOKIE", detail: `page ${page}` });
		}
		recorded[page] = merged;
	}
	fs.writeFileSync(file, `${JSON.stringify({ ...manifest, headers: recorded }, null, "\t")}\n`);
}

/**
 * Each `process.env` value that ebi wrote from a `.env` file, by name, across builds in this process.
 * Why on `globalThis`: two copies of this module in one process, such as two configs' imports, must
 * share it, or the second reads the first one's values as the real environment's.
 */
declare global {
	// oxlint-disable-next-line no-var -- a global that each copy of this module shares.
	var ebiInjectedEnv: Map<string, string> | undefined;
}
globalThis.ebiInjectedEnv ??= new Map<string, string>();
const injectedEnv = globalThis.ebiInjectedEnv;

async function prerenderInWorker(
	entry: string,
	dotenvKeys: readonly string[],
): ReturnType<typeof build> {
	const worker = new Worker(packageFile("vite/prerender-worker", ".ts"), {
		workerData: { entry, dotenvKeys },
	});
	type Message =
		| { result: Awaited<ReturnType<typeof build>> }
		| { error: { message: string; stack?: string; name?: string; code?: string } };
	try {
		// Why `exit` too: a worker that the process ends sends no message and no error.
		const message = await new Promise<Message>((resolve, reject) => {
			worker.once("message", resolve);
			worker.once("error", reject);
			worker.once("exit", (code) => {
				reject(new Error(`ebi: the prerender worker exited with ${String(code)}`));
			});
		});
		if ("error" in message) {
			throw Object.assign(new Error(message.error.message), message.error);
		}
		return message.result;
	} finally {
		await worker.terminate();
	}
}

/**
 * The ebi Vite plugin: plugin-rsc with ebi's entries, the route table as a virtual module, and the
 * build step that writes static pages, segment payloads, and PPR shells.
 *
 * `query` turns TanStack Query on or off. By default it is on only when the routes file declares a
 * route `prefetch`. When it is off, the browser loads no Query code, and app code that imports
 * `@tanstack/react-query` stops the build with `EBI_QUERY_OFF`. `query: { client }` names a module
 * whose default export makes the app's `QueryClient`. The router calls it once in the browser and
 * once for each server request, and uses its options as they are.
 *
 * @example
 * plugins: [ebi({ routes: "./app/routes.ts" })]
 */
/** Vite's default `resolve.extensions` that a route module can have, in its order. */
const VITE_EXTENSIONS = [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx"];

/**
 * The exports of a client route module by its import path in the routes file, or why the build
 * cannot read them. Why no Vite resolver: a lookup in a transform can wait on the routes module.
 */
function clientModuleExports(routesPath: string, source: string): readonly string[] | string {
	if (!source.startsWith(".")) {
		return "its path is not relative";
	}
	const base = path.resolve(path.dirname(routesPath), source);
	// Why Vite's default order: the build must read the file that the browser loads.
	const file = [base, ...VITE_EXTENSIONS.map((extension) => `${base}${extension}`)].find(
		(candidate) => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile() === true,
	);
	if (file == null) {
		return "the file is not there";
	}
	return (
		moduleExports(fs.readFileSync(file, "utf8"), file) ??
		"the file does not name all its exports, as with `export *`"
	);
}

export function ebi({
	routes,
	outDir = "build",
	allowedActionOrigins = [],
	query,
}: {
	routes: string;
	outDir?: string;
	/**
	 * TanStack Query on or off. Default: on only when a route declares `prefetch`. `{ client }` turns
	 * Query on with the app's own client: a path from the Vite root to a module whose default export
	 * makes a `QueryClient`.
	 */
	query?: boolean | { client: string };
	/**
	 * `Origin` hosts besides the request's own that may run an action, such as `example.com` or
	 * `*.previews.example.com` (one label). Use it behind a proxy that changes the host.
	 */
	allowedActionOrigins?: readonly string[];
}): Plugin[] {
	assertAllowedOrigins(allowedActionOrigins);
	let routesFile = "";
	/** The names that the last load took from the app's `.env` files, for the prerender's notice. */
	let dotenvKeys: string[] = [];
	/** The configured routes file, by its path and its real path. */
	let configuredIds = new Set<string>();
	/**
	 * Whether a module is the configured routes file: its exact ID, or a file with no query whose
	 * real path is the routes file's. Why the real path at transform time: a link can be made after
	 * the config loads, and `resolve.preserveSymlinks` keeps a second link's own path. Why no other
	 * query or module type: `?raw`, `?worker_file`, and a text import must keep the source as it is.
	 */
	function isRoutesFile(id: string, moduleType: string | undefined): boolean {
		if (moduleType != null && !["js", "jsx", "ts", "tsx"].includes(moduleType)) {
			return false;
		}
		if (configuredIds.has(id)) {
			return true;
		}
		const configured = routesFile.replace(/\?.*$/su, "");
		return (
			!id.includes("?") &&
			path.basename(id) === path.basename(configured) &&
			normalizePath(realPath(id)) === normalizePath(realPath(configured))
		);
	}
	let segmentDirectory = "";
	// Why here and not in `configResolved`: a build resolves the config once for each environment, and
	// each environment must name the same directory.
	// Why 16 hex digits: the directory is cached as immutable, so two builds must not share one.
	const buildId = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
	let appRoot = "";
	/**
	 * Why `serverHandler` off: in development, plugin-rsc's handler sits in Vite's middleware, so it
	 * answers each page before app-server's pipeline reaches the ebi adapter, and the page lacks the
	 * CSP nonce. `vite preview` keeps it (see `configurePreviewServer`), because app-server does not
	 * serve a preview. plugin-rsc reads the option in each server hook.
	 */
	const rscOptions: Parameters<typeof rsc>[0] = {
		serverHandler: false,
		entries: {
			client: packageFile("client/entry.browser"),
			rsc: packageFile(serverEntries[0][1]),
			ssr: packageFile(serverEntries[1][1]),
		},
	};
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
			return query !== false;
		}
		const found = routesSources(routesFile, appRoot);
		// Why keep earlier files: an editor can delete a file and write it again, and the new file
		// must still restart the server.
		sources = new Set([...sources, ...[...found.keys()].flatMap((file) => [file, realPath(file)])]);
		return [...found.values()].some((text) => PREFETCH.test(text)) && hasReactQuery(appRoot);
	}
	let withQuery = true;
	/** Whether the build keeps the router's hole code (see `DYNAMIC`). */
	let withDynamic = true;
	/** The code of each `prefetch` chunk of the client's routes file, by the hash in its id. */
	const prefetchChunks = new Map<string, string>();
	/** The hashes of the chunks of each version of the routes file, by its id. */
	const chunkOwners = new Map<string, string[]>();
	/** The app's client module from `query.client`, resolved in `configResolved`. */
	let clientModule: string | undefined;
	/**
	 * What each client route of the client build's routes file loads, by route id: the module that
	 * it imports, as the file names it, and the hash of its `prefetch` chunk.
	 */
	let clientRoutes: { importer: string; routes: Map<string, RouteModules> } | undefined;
	/** The preloads of the client build, which `buildApp` writes for the ssr entry. */
	let preloads = `export default ${JSON.stringify(NO_PRELOADS)}\n`;
	let urls = assetUrls({ base: "/" });
	return [
		{
			name: "ebi",
			config: (userConfig, { command }) => {
				// Why: the server builds bundle React, which picks its build from `NODE_ENV` when it runs. A
				// server started with no `NODE_ENV` would send a development payload that the production
				// client rejects. A build is for production, so the server builds say so.
				const define =
					command === "build" ? { "process.env.NODE_ENV": JSON.stringify("production") } : {};
				// Why a scan of the route table's files: an app with no `dynamic` route must not ship the
				// router's hole code. In development each app gets it, so an edit needs no restart.
				withDynamic =
					command !== "build" ||
					[
						...routesSources(
							path.resolve(userConfig.root ?? ".", routes),
							path.resolve(userConfig.root ?? "."),
						).values(),
					].some((text) => DYNAMIC.test(text.replaceAll(COMMENT_OR_STRING, " ")));
				const flag = { EBI_DYNAMIC_ROUTES: JSON.stringify(withDynamic) };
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
					define: flag,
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
				urls = assetUrls({
					base: config.base,
					renderBuiltUrl: config.experimental.renderBuiltUrl,
				});
				routesFile = path.resolve(config.root, routes);
				// Why the exact path: Vite gives a configured query back as it is.
				configuredIds = new Set([normalizePath(routesFile)]);
				// Why: a prerender runs loaders in this process, and a loader reads the deployment's values
				// from `process.env`, as React Router loads them. Without the `.env` files, a static page drops
				// what they configure. A value that the environment already sets wins.
				dotenvKeys = [];
				// Why: `loadEnv` gives back each `process.env` value, so a value that ebi wrote before would
				// hide an edit to its file, and a removed key would stay.
				for (const [name, value] of injectedEnv) {
					if (process.env[name] === value) {
						Reflect.deleteProperty(process.env, name);
					}
					injectedEnv.delete(name);
				}
				for (const [name, value] of Object.entries(loadEnv(config.mode, config.envDir, ""))) {
					if (process.env[name] == null) {
						process.env[name] = value;
						injectedEnv.set(name, value);
						dotenvKeys.push(name);
					}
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
				if (query != null && typeof query === "object") {
					clientModule = resolveSource(path.resolve(config.root, query.client));
					if (clientModule == null) {
						throw new EbiError({ code: "EBI_QUERY_CLIENT", detail: JSON.stringify(query.client) });
					}
				}
			},
			// Why: the first request loads React's server code in the rsc and ssr environments, which
			// takes about a second. The server loads it as soon as it listens, so the first page a person
			// opens is fast. Why clear the cache after an error: the module runner keeps a failed module, so
			// a passing failure, such as a database that is not up yet, would fail each request.
			configureServer(server) {
				// Why: plugin-rsc's own request handler is off, so that app-server's pipeline sends each page
				// to the ebi adapter. Under `vite dev`, no server would answer a page. Why at `listen`: Vitest
				// and other tools load modules through the dev server and never listen.
				if (!server.config.plugins.some((plugin) => plugin.name === APP_SERVER_START)) {
					server.listen = async () => {
						throw new EbiError({ code: "EBI_DEV_NEEDS_APP_SERVER" });
					};
				}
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
				// Why a check after the event and not at it: a save can empty the file and then write it.
				// The watcher sends the first event and drops the events of the same file in the next
				// 5 ms, so a check at the event can read the empty file and see no later event.
				let settled: ReturnType<typeof setTimeout> | undefined;
				server.watcher.on("all", (_event, file) => {
					if (sources.has(path.resolve(file)) || sources.has(realPath(file))) {
						clearTimeout(settled);
						settled = setTimeout(check, SAVE_SETTLES_MS);
					}
				});
				check();
				server.watcher.once("ready", check);
				function warm(): void {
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
				}
				// Why both: after a restart, app-server's HTTP server already listens, and the new runners
				// must still load React's server code and drop a failed import.
				if (server.httpServer?.listening === true) {
					warm();
				} else {
					server.httpServer?.once("listening", warm);
				}
				// Why: app-server runs Vite in middleware mode. There, Vite's error middleware logs a failed
				// request, such as a module that does not transform, and then calls `next()` with no error.
				// The pipeline goes on, and the ebi adapter answers 404. Why a returned hook: Vite adds its
				// error middleware after the hooks that `configureServer` returns, so this one runs first.
				return () => {
					if (server.config.server.middlewareMode === false) {
						return;
					}
					server.middlewares.use(
						// oxlint-disable-next-line eslint/max-params -- Connect calls a middleware with four parameters only for an error.
						(
							error: unknown,
							_request: unknown,
							response: ServerResponse,
							next: (error: unknown) => void,
						) => {
							// Why only a plugin error: Vite marks an error from a plugin hook, such as a module that
							// fails to transform, with the plugin's name. Any other error goes on to the error
							// handlers that come after this one.
							if (typeof error !== "object" || error == null || !("plugin" in error)) {
								next(error);
								return;
							}
							const err = viteError(error);
							server.config.logger.error(`${err.message}\n${err.frame}`, {
								timestamp: true,
								...(error instanceof Error && { error }),
							});
							server.environments.client.hot.send({ type: "error", err });
							response.statusCode = 500;
							response.setHeader("content-type", "text/plain;charset=utf-8");
							response.end(err.message);
						},
					);
				};
			},
			// Why: plugin-rsc's preview handler serves the build. This hook runs before plugin-rsc's.
			configurePreviewServer() {
				delete rscOptions.serverHandler;
			},
			// Why: plugin-rsc reads each `"use client"` directive before the bundler does, so the bundler's
			// warning that it may drop the directive does not apply.
			onLog(_level, log) {
				return !(log.code === "MODULE_LEVEL_DIRECTIVE" && log.message.includes('"use client"'));
			},
			resolveId(id, importer) {
				// Why: a routes file that a plugin makes has no file on disk, so Vite cannot find the
				// chunk beside it. The chunk takes the path of the routes file, and `load` gives its code.
				const chunk = PREFETCH_CHUNK.exec(id);
				if (chunk != null && importer != null && id.startsWith("./")) {
					const dir = path.dirname(importer.replace(/\?.*$/su, ""));
					return path.join(dir, id.slice(2, chunk.index)) + chunk[0];
				}
				if (id === ROUTES || id === APP_SERVER || id === QUERY) {
					return `\0${id}`;
				}
				if (id === PPR || id === PRELOADS) {
					// The build writes the module after the bundle, so the bundle imports it as a sidecar file.
					return this.environment.mode === "build" ? { id, external: true } : `\0${id}`;
				}
				return null;
			},
			async load(id) {
				const chunk = PREFETCH_CHUNK.exec(id);
				if (chunk != null) {
					const hash = chunk.groups?.hash ?? "";
					// Why: in dev, a chunk request can come before the routes file's transform, such as
					// after a restart of the server. Vite keeps the answer, so the routes file goes first.
					const { environment } = this;
					if (!prefetchChunks.has(hash) && "transformRequest" in environment) {
						await environment.transformRequest(id.slice(0, chunk.index)).catch(() => null);
					}
					// Why a module with no `default` and not `null` for a hash that the routes file does not
					// have, such as one of a page from before an edit: with `null`, Vite reads the routes
					// file itself for the chunk. The stub skips a chunk with no `default`, and the page's own
					// queries fetch.
					return prefetchChunks.get(hash) ?? "export {};";
				}
				if (id === `\0${ROUTES}`) {
					const file = JSON.stringify(routesFile);
					// Why no segment directory in the client: it has the build's id, so each client chunk
					// that imports this module would get a new name on each build. The document's payload
					// carries it.
					const lines = [
						`import * as app from ${file};`,
						...(this.environment.name === "client"
							? []
							: [`export const segmentDirectory = ${JSON.stringify(segmentDirectory)};`]),
						`export const allowedActionOrigins = ${JSON.stringify(allowedActionOrigins)};`,
					];
					if (this.environment.name !== "client") {
						// Why only on the server: the ssr build drops what the client build drops, and each
						// build loads the ssr entry after the client output, so a server module that reaches
						// the client output fails the build before a deploy. A plugin that changes only the
						// client environment's routes file is not covered; it must keep the same route options.
						// Why the catalog here: this module loads before the entry that sets it, and the error
						// shows its fix.
						const side = this.environment.name === "rsc" ? "client" : "server";
						const check = JSON.stringify(packageFile("core/manifest", ".ts"));
						const catalog = JSON.stringify(packageFile("core/errors", ".ts"));
						return [
							...lines,
							`import { assertDropped } from ${check};`,
							`import { errors, setErrorCatalog } from ${catalog};`,
							"setErrorCatalog(errors);",
							`assertDropped(app.default, ${JSON.stringify(side)});`,
							// Why `Reflect.get`: a routes file with no `handleError` must not warn of a missing export.
							'export const handleError = Reflect.get(app, "handleError");',
							"export default app.default;",
						].join("\n");
					}
					if (this.environment.mode !== "dev") {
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
					// Why `loadModule`: app-server's entry runs in the ssr environment, and the handler in the
					// rsc environment. Why for each request in development: each call gets the module after
					// HMR. Why one time in a build: an `import()` for each request goes through Node's module
					// loader for each request.
					// Why the catch in development: the handler cannot answer when its own module fails to load,
					// such as for a route table that throws, so this answer carries the overlay instead.
					const devError = JSON.stringify(packageFile("server/dev-error", ".ts"));
					return [
						`const rsc = () => import.meta.viteRsc.loadModule("rsc", "index");`,
						...(this.environment.mode === "dev"
							? [
									`import { devErrorDocument } from ${devError};`,
									"export default { fetch: async (request, context) => {",
									"\tlet handler;",
									"\ttry { handler = (await rsc()).default; } catch (error) {",
									"\t\tconsole.error(error);",
									"\t\treturn devErrorDocument(error, context?.nonce);",
									"\t}",
									"\treturn handler.fetch(request, context);",
									"} };",
									"export const prerenderedPaths = import.meta.env.DEV ? undefined : await (await rsc()).prerenderedPaths();",
								]
							: [
									"const built = await rsc();",
									"export default { fetch: (request, context) => built.default.fetch(request, context) };",
									"export const prerenderedPaths = import.meta.env.DEV ? undefined : await built.prerenderedPaths();",
								]),
					].join("\n");
				}
				if (id === `\0${QUERY}`) {
					if (!withQuery) {
						return `export { QueryClient, QueryClientProvider, useQueryClient, createQueryClient } from ${JSON.stringify(packageFile("query/off"))};`;
					}
					// Why here and not in a file of ebi: a bare import in a virtual module resolves from the
					// app's root, where the app installed Query. ebi's own directory may have none, as when ebi
					// is linked. Why the warning only in the browser in dev: a `staleTime` of 0 makes each
					// prefetched or server-sent query that inherits it fetch again on mount.
					return [
						`export { QueryClient, QueryClientProvider, useQueryClient } from ${JSON.stringify(TANSTACK_QUERY)};`,
						clientModule == null
							? [
									`import { QueryClient } from ${JSON.stringify(TANSTACK_QUERY)};`,
									"export function createQueryClient() {",
									"\treturn new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });",
									"}",
								].join("\n")
							: [
									`import create from ${JSON.stringify(normalizePath(clientModule))};`,
									"let warned = false;",
									"export function createQueryClient() {",
									"\tconst client = create();",
									'\tif (import.meta.env.DEV && typeof window !== "undefined" && !warned && (client.getDefaultOptions().queries?.staleTime ?? 0) === 0) {',
									"\t\twarned = true;",
									`\t\tconsole.warn(${JSON.stringify(STALE_TIME_WARNING)});`,
									"\t}",
									"\treturn client;",
									"}",
								].join("\n"),
					].join("\n");
				}
				if (id === `\0${PRELOADS}`) {
					// Why none in development: Vite serves each module by itself, with no bundle.
					return `export default ${JSON.stringify(NO_PRELOADS)}`;
				}
				return id === `\0${PPR}` ? "export default {}" : null;
			},
			// Why the normal order: a plugin listed before ebi can generate route options, and Vite's
			// TypeScript transform runs first, so `as` and `satisfies` are gone.
			// Why only the configured file, by its path and real path, with no query or lookup: each
			// import of the file then gets the same rewritten module. A routes path that Vite resolves to
			// another file, such as `./routes.js` for `routes.ts`, is not rewritten, and the load check
			// fails with a fix that says to name the file itself.
			transform(code, id, options) {
				if (!isRoutesFile(id, options?.moduleType)) {
					return null;
				}
				const file = id.replace(/\?.*$/su, "");
				const isEbi = (source: string): boolean =>
					source === "@ngrok/ebi" ||
					source.startsWith("@ngrok/ebi/") ||
					(source.startsWith(".") && isOwnFile(path.resolve(path.dirname(file), source)));
				const { logger } = this.environment;
				// Why a notice: the route's `ErrorBoundary` then does not stop its `headers` walk.
				const notice = (source: string, why: string): void => {
					logger.info(
						`[ebi] client route \`${source}\`: ${why}, so the server does not see its exports`,
					);
				};
				const out = dropRouteImports(code, {
					drop: this.environment.name === "rsc" ? "client" : "server",
					filename: id,
					moduleType: options?.moduleType,
					// Why no resolve: a lookup in a transform can wait on this module. A name or a path that
					// this test misses only skips the form check.
					isEbi,
					clientExports: (source) => {
						const exports = clientModuleExports(file, source);
						if (typeof exports !== "string") {
							return exports;
						}
						notice(source, exports);
						return null;
					},
					unplaced: (source) => {
						notice(source, "its import has no line long enough for the facts call");
					},
				});
				// Why only the client: the server runs `prefetch` on a document load, and the ssr build
				// never runs it.
				const hashes: string[] = [];
				const split =
					this.environment.name === "client"
						? splitPrefetch(out, {
								filename: id,
								moduleType: options?.moduleType,
								isEbi,
								chunkId: (chunk) => {
									const hash = createHash("sha256").update(chunk).digest("hex").slice(0, 16);
									hashes.push(hash);
									prefetchChunks.set(hash, chunk);
									return `./${path.basename(file)}?ebi-prefetch=${hash}`;
								},
							})
						: undefined;
				if (this.environment.name === "client" && this.environment.mode === "build") {
					const found = new Map<string, RouteModules>(
						[
							...clientRouteModules(out, { filename: id, moduleType: options?.moduleType, isEbi }),
						].map(([routeId, module]) => [routeId, { module }]),
					);
					// Why only a client route with an entry: a document of a server route hydrates with no
					// `prefetch` chunk, and the router loads each of them when the browser is idle.
					for (const [index, routeId] of (split?.routeIds ?? []).entries()) {
						const route = found.get(routeId);
						if (route != null) {
							route.prefetch = hashes[index];
						}
					}
					clientRoutes = { importer: id, routes: found };
				}
				// Why: each edit makes new hashes, so the dev server forgets the ones of the last version.
				for (const hash of chunkOwners.get(id) ?? []) {
					if (!hashes.includes(hash)) {
						prefetchChunks.delete(hash);
					}
				}
				chunkOwners.set(id, hashes);
				const result = split?.code ?? out;
				// Why no map: each replacement keeps the length and line breaks of what it replaces, and the
				// stubs go after the last line.
				return result === code ? null : { code: result, map: null };
			},
			renderChunk(code, chunk) {
				let out = code;
				for (const [module, file] of SIDECARS) {
					const relative = path.posix.relative(path.posix.dirname(chunk.fileName), file);
					out = out.replaceAll(module, relative.startsWith(".") ? relative : `./${relative}`);
				}
				return out === code ? null : { code: out };
			},
			// Why after the client bundle: only then does each module have its file. Why `isWrite`:
			// plugin-rsc builds once with no output first.
			async generateBundle(_options, bundle, isWrite) {
				if (this.environment.name !== "client" || !isWrite || clientRoutes == null) {
					return;
				}
				const { importer, routes: found } = clientRoutes;
				const resolved = await Promise.all(
					[...found].map(async ([routeId, { module, prefetch }]) => {
						const id = module == null ? undefined : (await this.resolve(module, importer))?.id;
						return [routeId, { module: id, prefetch }] as const;
					}),
				);
				preloads = urls.code(
					preloadsOf({
						chunks: Object.values(bundle).filter((item) => item.type === "chunk"),
						url: urls.url,
						routes: new Map(resolved),
					}),
				);
			},
			buildApp: {
				order: "post",
				async handler(builder) {
					const root = path.resolve(builder.config.root, outDir);
					const sidecar = path.join(root, "server", "rsc", PPR_FILE);
					fs.writeFileSync(sidecar, "export default {}\n");
					// Why before the prerender: a shell holds the preloads of its path.
					fs.writeFileSync(path.join(root, "server", PRELOADS_FILE), preloads);
					const { files, ppr, prefetch, dynamic, headers, envReads } = await prerenderInWorker(
						pathToFileURL(path.join(root, "server", "rsc", "index.js")).href,
						dotenvKeys,
					);
					// Why a notice and not an error: an app can mean it, such as a site's canonical origin.
					for (const [routeId, keys] of Object.entries(envReads)) {
						builder.config.logger.warn(
							`[ebi] route \`${routeId}\`: its prerender read ${keys.map((key) => `\`${key}\``).join(", ")} from a .env file at build time, directly or through a library, so the prerendered page keeps the build's value. Read public config from \`import.meta.env\`, and read per-deploy or per-request config in a \`dynamic()\` hole or in a route or layout with \`dynamic: true\`, which render on each request.`,
						);
					}
					// Why: the text scan can miss a `prefetch`, such as one from a file that an alias names. A
					// page that prefetches needs Query, so the build stops instead of shipping the stub.
					if (prefetch && !withQuery) {
						throw new EbiError({
							code: "EBI_QUERY_OFF",
							detail: "a route declares `prefetch`, and Query is off",
						});
					}
					// Why: the scan can miss a `dynamic` route, such as one from a generated table. The
					// client build then has no hole code, so the build stops.
					if (dynamic && !withDynamic) {
						throw new EbiError({ code: "EBI_DYNAMIC_SCAN" });
					}
					for (const file of files) {
						const out = path.join(root, "client", file.path);
						fs.mkdirSync(path.dirname(out), { recursive: true });
						fs.writeFileSync(out, file.data);
						builder.config.logger.info(`[ebi] ${file.log}`);
					}
					// Why: app-server serves a static file before ebi, so a file at a page's `/_ebi` would answer
					// its data request, such as one from `public/`.
					// Why files only: the build writes a page at `/docs/_ebi.html` to `docs/_ebi.html/index.html`.
					const client = path.join(root, "client");
					const reserved = fs
						.readdirSync(client, { recursive: true, withFileTypes: true })
						.filter((item) => item.isFile())
						.map((item) => path.relative(client, path.join(item.parentPath, item.name)))
						.find((file) => {
							const parts = file.split(path.sep);
							const name = parts.pop();
							return parts.includes("_ebi") || name === "_ebi" || name === "_ebi.html";
						});
					if (reserved != null) {
						throw new EbiError({ code: "EBI_PUBLIC_RESERVED", detail: reserved });
					}
					writeHostHeaders(client, {
						headers,
						withAppServer: builder.config.plugins.some((plugin) =>
							plugin.name.startsWith("@ngrok/app-server"),
						),
					});
					// Why `JSON.parse` of a text and not an object literal: a literal with the key
					// `__proto__`, such as a resource of that name in React's state, sets a prototype.
					fs.writeFileSync(
						sidecar,
						`export default JSON.parse(${JSON.stringify(JSON.stringify(ppr))})\n`,
					);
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
		...rsc(rscOptions),
		// Why: React Fast Refresh. An edit to a client component keeps its state instead of reloading the page.
		...react(),
		{
			// Why: a compiled server component fails only when it renders. Why the code after the other
			// plugins: an alias hides the import from a resolver, and plugin-rsc replaces a compiled
			// `"use client"` module with a reference, which is safe to render. Why the file on disk: a module
			// that ships compiled, such as a linked package, is not the app compiler's work.
			name: "ebi:compiler-in-rsc",
			applyToEnvironment: (environment) => environment.name === "rsc",
			transform: {
				order: "post",
				filter: { code: COMPILER_RUNTIME },
				handler(_code, id) {
					const source = readSource(id);
					if (source != null && !COMPILER_RUNTIME.test(source)) {
						throw new EbiError({ code: "EBI_COMPILER_IN_RSC", detail: `in ${id}` });
					}
					return null;
				},
			},
		},
	];
}
