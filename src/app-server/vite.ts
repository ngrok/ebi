import path from "node:path";

import type { FrameworkBuild } from "@ngrok/app-server/vite";

/** The module that the server entry of `@ngrok/app-server` imports. The ebi Vite plugin serves it. */
export const APP_SERVER_MODULE = "virtual:ebi/app-server";

/**
 * The build side of the ebi adapter for `@ngrok/app-server`. Pass it as the `framework` of
 * `appServer`, after the `ebi` plugin, so app-server compresses and records the files that the ebi
 * build writes.
 *
 * @example
 * plugins: [ebi({ routes: "./app/routes.ts" }), appServer({ framework: ebiAdapter() })]
 */
export function ebiAdapter(): FrameworkBuild {
	// Why a file path and not the package name: the server entry then resolves the run side from
	// any app layout, and also from this repo's fixtures, which cannot import the package by name.
	const extension = import.meta.filename.endsWith(".ts") ? ".ts" : ".js";
	return {
		serverModule: APP_SERVER_MODULE,
		runtimeModule: path.join(import.meta.dirname, `index${extension}`),
		contentTypes: { ".rsc": "text/x-component" },
		// Why always false: ebi prerenders inside its own build step, with no preview server.
		isPrerenderPass: () => false,
	};
}
