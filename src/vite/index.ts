import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import react from "@vitejs/plugin-react";
import rsc from "@vitejs/plugin-rsc";
import { isRunnableDevEnvironment, loadEnv } from "vite";
import type { Plugin } from "vite";

import type { build } from "../server/entry.rsc.js";

/**
 * The file of one of the package's modules. Why the extension check: the tests run this file from
 * `src`, where the modules are `.tsx`, and an app runs it from `dist`, where they are `.js`.
 */
function packageFile(name: string): string {
	const extension = import.meta.filename.endsWith(".ts") ? ".tsx" : ".js";
	return path.join(import.meta.dirname, "..", `${name}${extension}`);
}

const ROUTES = "virtual:ebi/routes";
const APP_SERVER = "virtual:ebi/app-server";
const PPR = "virtual:ebi/ppr-manifest";
const PPR_FILE = "__ebi_ppr.js";
/** The browser runtime's stand-in for the boot chunk's file name. */
const BOOT_PLACEHOLDER = "__EBI_BOOT__";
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
		const wrapped = new Set(["useEffect", "useLayoutEffect", "createElement", "default"]);
		const names = Object.keys(exports).filter(
			(exported) => !wrapped.has(exported) && /^[A-Za-z_$][\w$]*$/u.test(exported),
		);
		return [
			// Why the default export first: React is CommonJS, and its namespace can lack the named exports.
			`import * as N from ${source};`,
			"const R = N.default ?? N;",
			`import { markBoot, probeProps } from ${probe};`,
			...names.map((exported) => `export const ${exported} = R.${exported};`),
			"export function useEffect(effect, deps) { markBoot(2); return R.useEffect(effect, deps); }",
			"export function useLayoutEffect(effect, deps) { markBoot(2); return R.useLayoutEffect(effect, deps); }",
			`export function createElement(type, props, ...children) { if (typeof type === "string") probeProps(props); return R.createElement(type, props, ...children); }`,
			"export default { ...R, useEffect, useLayoutEffect, createElement };",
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
 * @example
 * plugins: [ebi({ routes: "./app/routes.ts" })]
 */
export function ebi({ routes, outDir = "build" }: { routes: string; outDir?: string }): Plugin[] {
	let routesFile = "";
	let bootChunk = "";
	let bootUrl = "";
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
			config: (_config, { command }) => {
				// Why: the server builds bundle React, which picks its build from `NODE_ENV` when it runs. A
				// server started with no `NODE_ENV` would send a development payload that the production
				// client rejects. A build is for production, so the server builds say so.
				const define =
					command === "build" ? { "process.env.NODE_ENV": JSON.stringify("production") } : {};
				return {
					resolve: { alias: { "react-router": packageFile("compat/react-router") } },
					environments: {
						client: { build: { outDir: `${outDir}/client` } },
						rsc: { define, build: { outDir: `${outDir}/server` } },
						ssr: { define, build: { outDir: `${outDir}/server/ssr` } },
					},
				};
			},
			configResolved(config) {
				routesFile = path.resolve(config.root, routes);
				// Why: a prerender runs loaders in this process, and a loader reads the deployment's values
				// from `process.env`. Without the `.env` files, a static page drops what they configure.
				// A value that the environment already sets wins.
				for (const [name, value] of Object.entries(loadEnv(config.mode, config.envDir, ""))) {
					process.env[name] ??= value;
				}
			},
			// Why: the first request loads React's server code in the rsc and ssr environments, which
			// takes about a second. The server loads it as soon as it listens, so the first page a person
			// opens is fast. An error here shows again on the request, so the warm-up ignores it.
			configureServer(server) {
				server.httpServer?.once("listening", () => {
					for (const [name, entry] of serverEntries) {
						const environment = server.environments[name];
						if (environment != null && isRunnableDevEnvironment(environment)) {
							environment.runner.import(packageFile(entry)).catch(() => null);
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
				if (id === ROUTES || id === APP_SERVER) {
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
					// Why a wrapper: `api` is optional, and a named import of a missing export fails the build.
					const lines = [
						`import * as app from ${file};`,
						// Why `Reflect.get`: a member read of a missing export makes the bundler warn.
						`export const api = Reflect.get(app, "api");`,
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
						"export default { fetch: async (request) => (await rsc()).default.fetch(request) };",
						"export const prerenderedPaths = import.meta.env.DEV ? undefined : await (await rsc()).prerenderedPaths();",
					].join("\n");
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
					const sidecar = path.join(root, "server", PPR_FILE);
					fs.writeFileSync(sidecar, "export default {}\n");
					// oxlint-disable-next-line typescript/no-unsafe-assignment -- `import()` of a built file has no type; it is this package's rsc entry.
					const entry: { build: typeof build } = await import(
						pathToFileURL(path.join(root, "server", "index.js")).href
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
