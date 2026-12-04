import { defineConfig } from "tsdown";

export default defineConfig({
	dts: true,
	clean: true,
	// Why unbundle: each module keeps its own file and its `"use client"` directive, so plugin-rsc
	// in the app's build sees the server and client boundaries that the source has.
	unbundle: true,
	deps: {
		neverBundle: [
			//,
			"@mdx-js/rollup",
			"@ngrok/app-server",
			"@tanstack/react-query",
			"@vitejs/plugin-rsc",
			"react",
			"react-dom",
			"remark-frontmatter",
			"remark-mdx-frontmatter",
			"rsc-html-stream",
			"vite",
			/^virtual:ebi\//u,
		],
	},
	inputOptions: {
		// Why: with `unbundle`, each module keeps its directive, so the warning that a bundle may drop it
		// does not apply. A test of `dist` would catch a lost directive.
		onLog(level, log, handler) {
			if (log.code !== "MODULE_LEVEL_DIRECTIVE") {
				handler(level, log);
			}
		},
	},
	minify: false,
	// Why no maps: the output is not minified, so a stack trace reads as it is.
	sourcemap: false,
	target: "ES2025",
	tsconfig: "tsconfig.json",
	fixedExtension: false,
	format: "esm",
	entry: ["./src/**/*.ts", "./src/**/*.tsx", "!./src/**/*.test.ts", "!./src/**/*.test.tsx"],
});
