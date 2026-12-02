import { describe, expect, it } from "vitest";

import { dropRouteImports } from "./route-imports.js";

const source = `import { layout, route } from "@ngrok/ebi";
export default [
	layout("root", { server: () => import("./root.tsx") }, [
		route("void", "/void", { server: () => import("./routes/_void(0)/x.tsx") }),
		route("app", "/app", { client: () => import(\`./pages/app).tsx\`), prerender: true }),
		route("both", "/both", { "server": () => import("./s.tsx"), prefetch: ({ prefetch }) => prefetch(q()) }),
	]),
];
`;

describe("dropRouteImports", () => {
	it("drops client imports for the rsc build, even with ) in the path", () => {
		const out = dropRouteImports(source, { drop: "client", filename: "routes.ts" });

		expect(out).toContain('route("app", "/app", { client: true, prerender: true })');
		expect(out).toContain('import("./routes/_void(0)/x.tsx")');
		expect(out).not.toContain("pages/app");
	});

	it("drops server imports for the ssr and client builds, with quoted keys", () => {
		const out = dropRouteImports(source, { drop: "server", filename: "routes.ts" });

		expect(out).not.toMatch(/import\("\.\/(?:root|routes|s)/u);
		expect(out).toContain("{ server: true }");
		expect(out).toContain('{ "server": true, prefetch: ({ prefetch }) => prefetch(q()) }');
		expect(out).toContain("import(`./pages/app).tsx`)");
	});

	it("leaves a function that does more than import alone", () => {
		const code = 'route("x", "/x", { server: () => { return import("./x.tsx"); } });';

		expect(dropRouteImports(code, { drop: "server", filename: "routes.ts" })).toBe(code);
	});
});
