// The site fixture's routes, served by `@ngrok/app-server` through the ebi adapter.
// Why the relative imports: they use the built package, as an app does. Run `pnpm run build` first.
import { appServer } from "@ngrok/app-server/vite";

import { ebiAdapter } from "../../../dist/app-server/vite.js";
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "../site/routes.ts" }), appServer({ framework: ebiAdapter() })],
};
