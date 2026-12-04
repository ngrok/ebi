// The MDX fixture: a `.mdx` route and a `.mdx` import compile to server components.
// Why the relative imports: they use the built package, as an app does. Run `pnpm run build` first.
import { ebi } from "../../../dist/vite/index.js";
import { mdx } from "../../../dist/vite/mdx.js";

export default {
	logLevel: "warn",
	plugins: [ebi({ routes: "./routes.ts" }), mdx({ components: "./app/mdx-components.tsx" })],
};
