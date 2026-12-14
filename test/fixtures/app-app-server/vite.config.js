// The app fixture's routes, served by `@ngrok/app-server` through the ebi adapter, as production
// runs them. `test/bench.ts` puts its row next to the app fixture's row. The two rows differ by
// app-server's work, such as compression and security headers.
// Why the relative imports: they use the built package, as an app does. Run `pnpm run build` first.
import { appServer } from "@ngrok/app-server/vite";

import { ebiAdapter } from "../../../dist/app-server/vite.js";
import { ebi } from "../../../dist/vite/index.js";
import app from "../app/vite.config.js";

export default {
	...app,
	plugins: [
		ebi({ routes: "../app/routes.ts", query: { client: "../app/app/query-client.ts" } }),
		appServer({ framework: ebiAdapter() }),
	],
};
