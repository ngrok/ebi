// The mantle fixture: an app on ngrok's design system, set up as mantle's docs say. It proves that
// mantle's theme, styles, and contexts work in ebi with no glue code.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { mantleThemePrunePlugin } from "@ngrok/mantle-vite-plugins";
import tailwindcss from "@tailwindcss/vite";

import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	// Why not `mantleSourcesPlugin`: it rewrites only CSS that the client environment transforms. A
	// server layout imports the CSS here, so the rsc environment transforms it, and the plugin warns
	// and changes nothing. It also reads only the client graph, which lacks the server components.
	plugins: [ebi({ routes: "./routes.ts" }), tailwindcss(), mantleThemePrunePlugin()],
};
