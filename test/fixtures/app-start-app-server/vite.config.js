// The TanStack Start baseline, served by `@ngrok/app-server` as production runs it. See
// `../app-app-server/vite.config.js`.
import { appServer } from "@ngrok/app-server/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import start from "../app-start/vite.config.js";

export default {
	...start,
	plugins: [tanstackStart({ srcDirectory: "../app-start/app" }), start.plugins[1], appServer()],
};
