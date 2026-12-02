// The React Router 8 baseline for `test/bench.ts`: the same pages as the app fixture, with loaders.
import { reactRouter } from "@react-router/dev/vite";

export default { logLevel: "warn", plugins: [reactRouter()] };
