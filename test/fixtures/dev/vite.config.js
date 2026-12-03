// The dev fixture: `vite dev` with HMR. The browser checks in `test/dev.e2e.ts` edit a copy of it and
// assert that client state and the Query cache survive each edit.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts", query: true })],
};
