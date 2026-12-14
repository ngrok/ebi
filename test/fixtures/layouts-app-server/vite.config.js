// The layouts fixture's routes, served by `@ngrok/app-server` through the ebi adapter, as production
// runs them. `test/bench-cpu.ts` loads its `/tagged`: a prerendered server page whose query misses
// its budget, so each request resumes the built shell's HTML (#260).
// Why the relative imports: they use the built package, as an app does. Run `pnpm run build` first.
import { appServer } from "@ngrok/app-server/vite";

import { ebiAdapter } from "../../../dist/app-server/vite.js";
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [
		ebi({ routes: "../layouts/routes.ts", query: { client: "../layouts/app/query-client.ts" } }),
		appServer({ framework: ebiAdapter() }),
	],
};
