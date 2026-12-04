// The dev fixture: `app-server start` with HMR. The browser checks in `test/dev.e2e.ts` edit a copy of
// it and assert that client state and the Query cache survive each edit.
// Why the relative imports: they use the built package, as an app does. Run `pnpm run build` first.
import { appServer } from "@ngrok/app-server/vite";

import { ebiAdapter } from "../../../dist/app-server/vite.js";
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts", query: true }), appServer({ framework: ebiAdapter() })],
};
