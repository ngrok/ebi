// The held fixture: islands that hydrate after a navigation (#76). Why not the app fixture: the
// bench measures its JS, and these islands keep router hooks that its pages tree-shake out.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts" })],
};
