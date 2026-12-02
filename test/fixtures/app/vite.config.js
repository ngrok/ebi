// The app fixture: a dashboard-style app with client routes that TanStack Query drives, a server
// route that reads the request, and a query that misses the server's time budget.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts" })],
};
