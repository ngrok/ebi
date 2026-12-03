import { appServer } from "@ngrok/app-server/vite";
import { ebiAdapter } from "@ngrok/ebi/app-server/vite";
import { ebi } from "@ngrok/ebi/vite";
import { mantleThemePrunePlugin } from "@ngrok/mantle-vite-plugins";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
	// Why no `mantleSourcesPlugin`: the root layout is a server component, so the plugin cannot see
	// its CSS. `app/app.css` imports `source-all.css` in its place.
	plugins: [
		ebi({ routes: "./app/routes.ts" }),
		appServer({ framework: ebiAdapter() }),
		tailwindcss(),
		mantleThemePrunePlugin(),
	],
});
