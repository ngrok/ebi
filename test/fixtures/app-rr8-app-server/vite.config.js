// The React Router 8 baseline, served by `@ngrok/app-server` as production runs it. See
// `../app-app-server/vite.config.js`.
import { appServer } from "@ngrok/app-server/vite";
import { reactRouter } from "@react-router/dev/vite";

export default { logLevel: "warn", plugins: [reactRouter(), appServer()] };
