// The site fixture on the `vercel()` host of `@ngrok/app-server`: the CDN serves the static pages and
// the segment files, and one function serves the rest. The build writes `.vercel/output`.
// Why the relative imports: they use the built package, as an app does. Run `pnpm run build` first.
import { appServer } from "@ngrok/app-server/vite";
import { vercel } from "@ngrok/app-server/vercel/vite";

import { ebiAdapter } from "../../../dist/app-server/vite.js";
import { ebi } from "../../../dist/vite/index.js";

export default {
	logLevel: "warn",
	// Why: the routes are the site fixture's, and so are their `.env` files.
	envDir: "../site",
	plugins: [
		ebi({ routes: "../site/routes.ts" }),
		appServer({ framework: ebiAdapter(), host: vercel({ cdnPages: true }) }),
	],
};
