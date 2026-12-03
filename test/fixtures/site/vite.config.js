// The site fixture: static pages, a partial prerender, and a form that works with no JavaScript.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	// `partner.example` may post to the echo resource, for the origin check of resources.
	plugins: [ebi({ routes: "./routes.ts", allowedActionOrigins: ["partner.example"] })],
};
