// The large static site fixture: 500 prerendered pages, the size of a blog. The bench measures the
// bytes of one document, so a list that grows with the site and goes into each page shows.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts" })],
};
