// The errors fixture: route error boundaries, not-found pages, and redirects.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts" })],
	// Why minified server builds: the server finds the segment that threw by a component name in the
	// error's component stack, so the checks prove that the name survives minification.
	environments: { rsc: { build: { minify: true } }, ssr: { build: { minify: true } } },
};
