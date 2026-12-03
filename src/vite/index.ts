import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import rsc from "@vitejs/plugin-rsc";
import { loadEnv } from "vite";
import type { Plugin } from "vite";

import { PRELOAD_FILE } from "../core/routes.js";
import type { build } from "../server/entry.rsc.js";
import { segmentPreloads } from "./preload.js";
import type { AssetsManifest } from "./preload.js";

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

/**
 * Why a text rewrite of the routes file: in each build, the route modules of the other side must not
 * reach the bundle. The rsc build keeps `server` imports and drops `client` imports; the ssr and
 * client builds do the opposite. `true` keeps the fact that the route has that module.
 */
const CLIENT_IMPORT = /client:\s*\(\)\s*=>\s*import\([^)]*\)/gu;
const SERVER_IMPORT = /server:\s*\(\)\s*=>\s*import\([^)]*\)/gu;

/**
 * The ebi Vite plugin: plugin-rsc with ebi's entries, the route table as a virtual module, and the
 * build step that writes static pages, segment payloads, and PPR shells.
 *
 * @example
 * plugins: [ebi({ routes: "./app/routes.ts" })]
 */
export function ebi({ routes, outDir = "build" }: { routes: string; outDir?: string }): Plugin[] {
	let routesFile = "";
	return [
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
					// Why a wrapper: `api` is optional, and a named import of a missing export fails the build.
					return [
						`import * as app from ${JSON.stringify(routesFile)};`,
						"export default app.default;",
						// Why `Reflect.get`: a member read of a missing export makes the bundler warn.
						`export const api = Reflect.get(app, "api");`,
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
					// oxlint-disable-next-line typescript/no-unsafe-assignment -- plugin-rsc writes this file; `AssetsManifest` names the fields read.
					const assets: { default: AssetsManifest } = await import(
						pathToFileURL(path.join(root, "server", "__vite_rsc_assets_manifest.js")).href
					);
					const preloads = segmentPreloads(
						files.flatMap((file) =>
							file.routeId == null || typeof file.data === "string"
								? []
								: [{ routeId: file.routeId, data: file.data }],
						),
						assets.default,
					);
					const preloadFile = path.join(root, "client", PRELOAD_FILE);
					fs.mkdirSync(path.dirname(preloadFile), { recursive: true });
					fs.writeFileSync(preloadFile, JSON.stringify(preloads));
					builder.config.logger.info(
						`[ebi] chunk preloads: ${Object.keys(preloads.routes).join(", ") || "none"}`,
					);
					builder.config.logger.info(`[ebi] ppr shells: ${Object.keys(ppr).join(", ") || "none"}`);
				},
			},
		},
		...rsc({
			entries: {
				client: packageFile("client/entry.browser"),
				rsc: packageFile("server/entry.rsc"),
				ssr: packageFile("server/entry.ssr"),
			},
		}),
	];
}
