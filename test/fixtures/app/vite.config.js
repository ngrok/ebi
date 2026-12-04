// The app fixture: a dashboard-style app with client routes that TanStack Query drives, a server
// route that reads the request, a query that misses the server's time budget, and the app's own
// Query client.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts", query: { client: "./app/query-client.ts" } })],
	// Why: each level of the `/deep` chain is its own chunk, as shared modules are in a large app.
	environments: {
		client: {
			build: {
				rolldownOptions: {
					output: {
						codeSplitting: {
							includeDependenciesRecursively: false,
							groups: ["deep-1", "deep-2", "deep-3"].map((name) => ({
								name,
								test: new RegExp(`${name}\\.ts$`, "u"),
							})),
						},
					},
				},
			},
		},
	},
};
