import { defineConfig } from "vitest/config";

// The end-to-end checks in a real browser. They build the fixture apps, so they run apart from the
// unit tests: `pnpm run build`, then `pnpm run test:fixtures`.
export default defineConfig({
	test: {
		include: ["test/*.e2e.ts"],
		environment: "node",
		hookTimeout: 120_000,
		testTimeout: 30_000,
		// Why: the checks build the fixtures as an app's production build does. Vitest sets `test`, and
		// with it Vite would compile JSX for React's development build.
		env: { NODE_ENV: "production" },
	},
});
