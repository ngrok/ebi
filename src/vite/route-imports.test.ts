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

	it.each([
		["a block body", 'route("x", "/x", { client: () => { return import("./x.tsx"); } });'],
		["a variable", 'const page = () => import("./x.tsx");\nroute("x", "/x", { server: page });'],
		["a wrapper", 'route("x", "/x", { "client": lazy(() => import("./x.tsx")) });'],
	])("fails the build for %s, on both sides", (_form, code) => {
		for (const drop of ["server", "client"] as const) {
			expect(() => dropRouteImports(code, { drop, filename: "routes.ts" })).toThrow(
				/EBI_ROUTE_IMPORT_FORM[^]*routes\.ts:\d/u,
			);
		}
	});

	it("reads `[client]` as a variable, not the key, and keeps `true`", () => {
		const code = 'const client = "c";\nroute("x", "/x", { [client]: 1, server: true });';

		expect(dropRouteImports(code, { drop: "server", filename: "routes.ts" })).toBe(code);
	});
});
