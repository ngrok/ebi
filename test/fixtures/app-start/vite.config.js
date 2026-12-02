// The TanStack Start baseline for `test/bench.ts`: the same pages as the app fixture, with route
// loaders that call server functions, and intent preload on each link.
import { tanstackStart } from "@tanstack/react-start/plugin/vite";

export default {
	logLevel: "warn",
	plugins: [
		tanstackStart({ srcDirectory: "app" }),
		// Why: TanStack Router marks its modules "use client", and this build has no server components.
		{ name: "quiet-directives", onLog: (_level, log) => log.code !== "MODULE_LEVEL_DIRECTIVE" },
	],
	environments: {
		client: { build: { outDir: "build/client" } },
		ssr: { build: { outDir: "build/server" } },
	},
};
