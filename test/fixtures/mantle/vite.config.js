// The mantle fixture: an app on ngrok's design system, set up as mantle's docs say. It proves that
// mantle's theme, styles, and contexts work in ebi with no glue code.
// Why the relative import: it uses the built package, as an app does. Run `pnpm run build` first.
import { mantleSourcesPlugin } from "@ngrok/mantle-vite-plugins";
import tailwindcss from "@tailwindcss/vite";

import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts" }), tailwindcss(), mantleSourcesPlugin()],
};
