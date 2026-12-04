import { describe, expect, it } from "vitest";

import { dropRouteImports } from "./route-imports.js";

const head = 'import { layout, route as page } from "@ngrok/ebi";\n';

const source = `${head}export default [
	layout("root", { server: () => import("./root.tsx") }, [
		page("void", "/void", { server: () => import("./routes/_void(0)/x.tsx") }),
		page("app", "/app", { client: () => (import(\`./pages/app).tsx\`)), prerender: true }),
		page("both", "/both", { "server": () => import("./s.tsx"), prefetch: ({ prefetch }) => prefetch(q()) }),
	]),
];
`;

async function drop(code: string, side: "server" | "client"): Promise<string> {
	return dropRouteImports(code, {
		drop: side,
		filename: "routes.ts",
		isEbi: async (from) => from === "@ngrok/ebi",
	});
}

describe("dropRouteImports", () => {
	it("drops client imports for the rsc build, even with ) in the path, and keeps each position", async () => {
		const out = await drop(source, "client");

		expect(out).toMatch(/page\("app", "\/app", \{ client: true +, prerender: true \}\)/u);
		expect(out).toContain('import("./routes/_void(0)/x.tsx")');
		expect(out).not.toContain("pages/app");
		expect(out).toHaveLength(source.length);
		expect(out.indexOf("prerender")).toBe(source.indexOf("prerender"));
	});

	it("drops server imports for the ssr and client builds, with quoted keys", async () => {
		const out = await drop(source, "server");

		expect(out).not.toMatch(/import\("\.\/(?:root|routes|s)/u);
		expect(out).toMatch(
			/\{ "server": true +, prefetch: \(\{ prefetch \}\) => prefetch\(q\(\)\) \}/u,
		);
		expect(out).toContain("import(`./pages/app).tsx`)");
	});

	it("keeps the line breaks of a multiline import, so later lines do not move", async () => {
		const code = `${head}page("p", "/", {\n\tserver: () =>\n\t\timport("./srv"),\n});\nthrow new Error("later");\n`;
		const out = await drop(code, "server");

		expect(out.split("\n")).toHaveLength(code.split("\n").length);
		expect(out.split("\n")[5]).toBe('throw new Error("later");');
	});

	it("leaves other objects alone, even with a `server` or `client` key", async () => {
		const code = `${head}const labels = { server: "Server", client: () => import("./x.tsx") };\npage("x", "/", { client: () => import("./x.tsx") });\n`;

		await expect(drop(code, "server")).resolves.toBe(code);
		await expect(drop(code, "client")).resolves.toContain(
			'labels = { server: "Server", client: () => import("./x.tsx") }',
		);
	});

	it("leaves options it cannot see to the load-time check", async () => {
		const code = `${head}import { options } from "./options.ts";\npage("x", "/", { ...options });\npage("y", "/y", options);\n`;

		await expect(drop(code, "server")).resolves.toBe(code);
	});

	it.each([
		["a block body", 'page("x", "/x", { client: () => { return import("./x.tsx"); } });'],
		["a variable", 'const load = () => import("./x.tsx");\npage("x", "/x", { server: load });'],
		["a wrapper", 'page("x", "/x", { "client": lazy(() => import("./x.tsx")) });'],
		["a path the source does not name", 'page("x", "/x", { client: () => import(choose()) });'],
		["`true`", 'page("x", "/x", { client: true });'],
		[
			"a computed key",
			'const side = "server";\npage("x", "/x", { [side]: () => import("./x.tsx") });',
		],
	])("fails the build for %s, on both sides", async (_form, body) => {
		for (const side of ["server", "client"] as const) {
			await expect(drop(`${head}${body}`, side)).rejects.toThrow(
				/EBI_ROUTE_IMPORT_FORM[^]*routes\.ts: /u,
			);
		}
	});

	it("reads a computed key that the source spells out", async () => {
		const out = await drop(
			`${head}page("x", "/x", { ["server"]: () => import("./x.tsx") });`,
			"server",
		);

		expect(out).toMatch(/\["server"\]: true +\}/u);
	});

	it("leaves a function of the same name from another module alone", async () => {
		const code =
			'import { route as log } from "./telemetry.js";\nlog("event", "/", { client: "mobile", server: () => import("./x.tsx") });\n';

		await expect(drop(code, "server")).resolves.toBe(code);
	});

	it("rewrites a call through a namespace import", async () => {
		const code =
			'import * as ebi from "@ngrok/ebi";\nebi.route("p", "/", { client: () => import("./p.tsx") });\n';

		await expect(drop(code, "client")).resolves.toMatch(/\{ client: true +\}/u);
	});

	it("keeps each line break and UTF-16 column, so later code keeps its source position", async () => {
		const code = `${head}page("p", "/", { server: (\n) => import("./🌊.tsx"), prerender: after() });\nlater();\n`;
		const out = await drop(code, "server");

		expect(out).toHaveLength(code.length);
		expect(out.indexOf("prerender")).toBe(code.indexOf("prerender"));
		expect(out.indexOf("later")).toBe(code.indexOf("later"));
		expect(out.split("\n").map((line) => line.length)).toStrictEqual(
			code.split("\n").map((line) => line.length),
		);
		expect(out).toMatch(/server: +\ntrue +, prerender/u);
	});
});
