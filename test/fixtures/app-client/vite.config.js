// The app fixture with no server component: each layout and each page is a client route, as in the
// dashboard. An app like this must pay nothing for RSC (#121).
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts", query: { client: "../app/app/query-client.ts" } })],
};
