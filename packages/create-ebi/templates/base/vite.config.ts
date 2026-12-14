import { appServer } from "@ngrok/app-server/vite";
import { ebiAdapter } from "@ngrok/ebi/app-server/vite";
import { ebi } from "@ngrok/ebi/vite";
import { mantleSourcesPlugin } from "@ngrok/mantle-vite-plugins";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		ebi({ routes: "./app/routes.ts" }),
		appServer({ framework: ebiAdapter() }),
		tailwindcss(),
		mantleSourcesPlugin(),
	],
});
