// The layouts fixture: PPR documents of client pages that take their layouts from the build.
// Why not the app fixture: the bench measures its JS, and these pages add routes and hooks to it.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts", query: { client: "./app/query-client.ts" } })],
};
