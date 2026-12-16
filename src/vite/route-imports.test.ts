import { describe, expect, it } from "vitest";

import { clientRouteModules, dropRouteImports, moduleExports } from "./route-imports.js";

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
		isEbi: (from) => from === "@ngrok/ebi",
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

	it("gives the rsc build each client module's exports, and keeps each position", async () => {
		const out = dropRouteImports(source, {
			drop: "client",
			filename: "routes.ts",
			isEbi: (from) => from === "@ngrok/ebi",
			clientExports: (from) => (from === "./pages/app).tsx" ? ["default", "ErrorBoundary"] : null),
		});
		const table = out.slice(0, source.length);

		expect(table).toMatch(/\{ client: __ebiClient\(0\) +, prerender: true \}/u);
		expect(table.indexOf("prerender")).toBe(source.indexOf("prerender"));
		expect(out.slice(source.length)).toBe(
			'\nfunction __ebiClient(i) {\n\treturn [{ exports: ["default","ErrorBoundary"] }][i];\n}\n',
		);
	});

	it("names the facts function apart from the app's names, and reports an import with no room", async () => {
		const code = `${source}const __ebiClient = 1;\nconst other = { client: () =>\n\timport(\n\t\t"./a.tsx"\n\t) };\n`;
		const missed: string[] = [];
		const out = dropRouteImports(code, {
			drop: "client",
			filename: "routes.ts",
			isEbi: (from) => from === "@ngrok/ebi",
			clientExports: () => ["default"],
			unplaced: (from) => {
				missed.push(from);
			},
		});

		expect(out).toContain("client: __ebiClient_(0)");
		expect(out).toContain("function __ebiClient_(i)");
		expect(missed).toStrictEqual(["./a.tsx"]);
		expect(out.indexOf("other")).toBe(code.indexOf("other"));
	});

	it("keeps `true` for a client module whose exports are unknown", async () => {
		const out = dropRouteImports(source, {
			drop: "client",
			filename: "routes.ts",
			isEbi: (from) => from === "@ngrok/ebi",
			clientExports: () => null,
		});

		expect(out).toBe(await drop(source, "client"));
	});

	it.each([
		[
			"a default and named exports",
			"export default function P() {}\nexport const handle = 1;\nexport { B as ErrorBoundary };",
			["default", "handle", "ErrorBoundary"],
		],
		[
			"a named re-export",
			'export { Boundary as ErrorBoundary } from "./b.tsx";',
			["ErrorBoundary"],
		],
		["a namespace re-export", 'export * as ns from "./b.tsx";', ["ns"]],
		["`export *`", 'export * from "./b.tsx";', undefined],
		[
			"type-only exports",
			'export type Tab = string;\nexport interface P {}\nexport type { B } from "./b.tsx";\nexport { type C as ErrorBoundary, D };\nexport declare const e: number;\nexport enum Kind { A }',
			["D", "Kind"],
		],
	])("reads the exports of a module with %s", (_, code, names) => {
		expect(moduleExports(code, "page.tsx")).toStrictEqual(names);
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

	it("drops `handleError` and each import that only it reads for the ssr and client builds", async () => {
		const code = `${head}import { capture } from "tracker";\nimport { both } from "shared";\nimport "side-effect";\nexport const handleError = (error) => { capture(error); both(); };\nexport default [page("p", "/", { prefetch: () => both() })];\n`;
		const out = await drop(code, "server");

		expect(out).not.toMatch(/handleError|tracker|capture/u);
		expect(out).toContain('import { both } from "shared";');
		expect(out).toContain('import "side-effect";');
		expect(out.indexOf("export default")).toBe(code.indexOf("export default"));
		await expect(drop(code, "client")).resolves.toBe(code);
	});

	it("drops a private helper that only `handleError` reads, with the imports that only it reads", async () => {
		const code = `${head}import { capture } from "tracker";\nfunction report(e) { capture(e); }\nexport const handleError = report;\nexport default [];\n`;
		const out = await drop(code, "server");

		expect(out).not.toMatch(/tracker|capture|report/u);
		expect(out).toContain("export default [];");
	});

	it("keeps a value that only `handleError` reads when making it changes the route table", async () => {
		const code = `${head}const routes = [];\nconst count = routes.push(page("p", "/"));\nexport function handleError() { console.log(count); }\nexport default routes;\n`;
		const out = await drop(code, "server");

		expect(out).toContain("const count = routes.push(");
		expect(out).not.toContain("handleError");
	});

	it("drops a destructured helper that only `handleError` reads, with its import", async () => {
		const code = `${head}import * as sdk from "tracker";\nconst { capture } = sdk;\nexport const handleError = capture;\nexport default [];\n`;
		const out = await drop(code, "server");

		expect(out).not.toMatch(/tracker|capture|sdk/u);
	});

	it("keeps an import whose name `handleError` only reads as a property key", async () => {
		const code = `${head}import name from "setup";\nexport function handleError(e) { return e.name; }\nexport default [];\n`;
		const out = await drop(code, "server");

		expect(out).toContain('import name from "setup";');
		expect(out).not.toContain("handleError");
	});

	it.each([
		["a parameter", "function log(handleError) { handleError(); }"],
		["a destructured parameter", "const log = ({ handleError }) => handleError();"],
		["a default parameter", "const log = (handleError = () => {}) => handleError();"],
		[
			"a `var` in a nested block",
			"function log() { if (true) { var handleError = 1; } return handleError; }",
		],
		["a `let` in a block", "{ let handleError = 1; handleError++; }"],
		["a `const` in a block", "if (true) { const handleError = 1; console.log(handleError); }"],
		["a `class` in a block", "{ class handleError {} new handleError(); }"],
		["a `catch` parameter", "try {} catch (handleError) { console.log(handleError); }"],
		["a loop variable", "for (const handleError of []) { console.log(handleError); }"],
		["a static block's `var`", "class D { static { var handleError = 1; handleError++; } }"],
		["a `let` in a switch case", "switch (1) { case 1: let handleError = 1; handleError++; }"],
		["a named function expression", "const log = function handleError() { return handleError; };"],
	])("drops `handleError` when %s in another scope shadows it", async (_, statement) => {
		const code = `${head}import { capture } from "tracker";\n${statement}\nexport const handleError = capture;\nexport default [];\n`;
		const out = await drop(code, "server");

		expect(out).not.toMatch(/tracker|export const handleError/u);
		expect(out).toContain(statement);
	});

	it.each([
		["next to a block that shadows it", "{ let handleError = 1; }\nconsole.log(handleError);"],
		[
			"in a parameter default beside a body `var`",
			"export function log(a = handleError) { var handleError = 1; return a; }",
		],
		[
			"in an arrow's parameter default beside a body `var`",
			"export const log = (a = handleError) => { var handleError = 1; return a; };",
		],
		["in a switch discriminant", "switch (handleError) { case 0: let handleError = 1; }"],
		[
			"in a class field beside a static block's `var`",
			"export const C = class { x = handleError; static { var handleError = 1; } };",
		],
		[
			"in a class heritage beside a static block's `var`",
			"export const C = class extends handleError { static { var handleError = 1; } };",
		],
		[
			"in a function beside a class's static block `var`",
			"export function f() { class D { static { var handleError = 1; } } return handleError; }",
		],
		[
			"in a parameter decorator beside a parameter of that name",
			"const dec = (x) => () => {};\nexport class A { m(@dec(handleError) a, handleError) {} }",
		],
		[
			"in a class expression's decorator beside its name",
			"const dec = (x) => (c) => c;\nexport const C = (@dec(handleError) class handleError {});",
		],
	])("still refuses a read of the hook %s", async (_, statement) => {
		const code = `${head}export const handleError = () => {};\n${statement}\nexport default [];\n`;

		await expect(drop(code, "server")).rejects.toThrow("EBI_HANDLE_ERROR_FORM");
	});

	it("keeps the statements around a dropped `handleError` apart in a file with no semicolons", async () => {
		const code = `${head}const routes = []\nexport function handleError() {}\n(() => {})()\nexport default routes\n`;
		const out = await drop(code, "server");

		expect(out).toMatch(/const routes = \[\]\n; +\n\(\(\) => \{\}\)\(\)/u);
		expect(out).toHaveLength(code.length);
	});

	it.each([
		["a re-export", 'export { capture as handleError } from "tracker";'],
		["an export list", "const handleError = () => {};\nexport { handleError };"],
		["an assignment after the declaration", "export let handleError;\nhandleError = () => {};"],
		["two declarators", "export const handleError = () => {}, other = 1;"],
		["`export *`", 'export * from "./hooks.js";'],
		["a quoted re-export", 'export { capture as "handleError" } from "tracker";'],
		[
			"a destructured binding",
			'import * as sdk from "tracker";\nexport const { capture: handleError } = sdk;',
		],
	])("refuses `handleError` in %s, which the build cannot drop", async (_, statement) => {
		const code = `${head}${statement}\nexport default [];\n`;

		await expect(drop(code, "server")).rejects.toThrow("EBI_HANDLE_ERROR_FORM");
	});

	it("leaves a `server` or `client` with another value alone, and drops a lazy import anywhere", async () => {
		const code = `${head}const labels = { server: "Server" };\nconst defaults = { client: () => import("./d.tsx") };\npage("x", "/", { ...defaults, client: () => import("./x.tsx") });\n`;
		const out = await drop(code, "client");

		expect(out).toContain('labels = { server: "Server" }');
		expect(out).not.toMatch(/import\("\.\/[dx]\.tsx"\)/u);
		await expect(drop(code, "server")).resolves.toBe(code);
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

	it("does not check the options of a function of the same name from another module", async () => {
		const code =
			'import { route as log } from "./telemetry.js";\nlog("event", "/", { client: "mobile" });\n';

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

	it("drops only the outer import when one holds another", async () => {
		const code = `${head}page("a", "/", { server: () => import("./a", page("b", "/b", { server: () => import("./b") })) });\n`;
		const out = await drop(code, "server");

		expect(out.match(/true/gu)).toHaveLength(1);
		expect(out).toHaveLength(code.length);
	});

	it("checks a call through a bracket member or parentheses, and a parenthesized path", async () => {
		const code =
			'import * as ebi from "@ngrok/ebi";\nebi["route"]("p", "/", { server: () => import(("./p.tsx")) });\n(ebi.route)("q", "/q", { client: lazy(() => import("./q.tsx")) });\n';

		await expect(drop(code, "server")).rejects.toThrow(/EBI_ROUTE_IMPORT_FORM[^]*lazy/u);
		await expect(drop(code.slice(0, code.lastIndexOf("(ebi.route)")), "server")).resolves.toMatch(
			/server: true +\}/u,
		);
	});

	it("keeps U+2028 and U+2029 line terminators", async () => {
		const code = `${head}page("p", "/", { server: () =>\u2028import("./p")\u2029 });\n`;
		const out = await drop(code, "server");

		expect(out).toContain("\u2028");
		expect(out).toContain("\u2029");
		expect(out).toHaveLength(code.length);
	});

	it.each(["routes.jsx", "routes.js"])("parses JSX in %s", async (filename) => {
		const code = `${head}export const icon = <i />;\npage("p", "/", { server: () => import("./p") });\n`;

		expect(dropRouteImports(code, { drop: "server", filename, isEbi: () => true })).toMatch(
			/server: true +\}/u,
		);
	});

	it("reads a parenthesized literal key", async () => {
		await expect(
			drop(`${head}page("p", "/", { [("server")]: () => import("./p") });`, "server"),
		).resolves.toMatch(/\[\("server"\)\]: true +\}/u);
	});

	it("reads a numeric key, and an angle-bracket type assertion", async () => {
		await expect(
			drop(
				`${head}page("p", "/", { 404: "missing", server: <Load>(() => import("./p")) });`,
				"server",
			),
		).resolves.toMatch(/server: true +\}/u);
	});

	it("parses a TypeScript module with no extension by its module type", () => {
		const typed = 'export default [{ server: () => import("./p") }] as const;\n';

		expect(
			dropRouteImports(typed, {
				drop: "server",
				filename: "\0generated-routes",
				isEbi: () => false,
				moduleType: "ts",
			}),
		).toMatch(/server: true/u);
	});

	it("parses TypeScript with JSX in a queried .tsx file", () => {
		const code = `${head}export const icon = (<i />) as unknown;\npage("p", "/", { server: () => import("./p") });\n`;

		expect(
			dropRouteImports(code, {
				drop: "server",
				filename: "routes.tsx?view=routes",
				isEbi: () => true,
			}),
		).toMatch(/server: true +\}/u);
	});

	it("checks each arm of conditional options, a parenthesized namespace, and reads a bigint key", async () => {
		await expect(
			drop(
				`${head}page("p", "/", flag ? { server: () => { return import("./s.js"); } } : { client: () => import("./c.js") });`,
				"client",
			),
		).rejects.toThrow(/EBI_ROUTE_IMPORT_FORM/u);
		await expect(
			drop(
				'import * as ebi from "@ngrok/ebi";\n(ebi).route("p", "/", { server: () => { return import("./p.js"); } });\n',
				"server",
			),
		).rejects.toThrow(/EBI_ROUTE_IMPORT_FORM/u);
		await expect(
			drop(`${head}page("p", "/", { 1n: "extra", server: () => import("./p.js") });`, "server"),
		).resolves.toMatch(/server: true +\}/u);
	});

	it("does not check the guard on the left of &&", async () => {
		await expect(
			drop(
				`${head}page("p", "/", ((flag ? { client: "web" } : null) && { server: () => import("./a.js") }) ?? { server: () => import("./b.js") });`,
				"server",
			),
		).resolves.toMatch(/server: true +\}\) \?\? \{ server: true +\}/u);
	});
});

describe("clientRouteModules", () => {
	const modules = (code: string): [string, string][] => [
		...clientRouteModules(code, { filename: "routes.ts", isEbi: (from) => from === "@ngrok/ebi" }),
	];

	it("gives the module of each client page and client layout, by route id", () => {
		const found = modules(`${head}export default [
	layout("shell", { client: () => import("./shell.tsx") }, [
		page("app", "/app", { client: () => (import(\`./pages/app).tsx\`)), prerender: true }),
		page("docs", "/docs", { server: () => import("./docs.tsx") }),
	]),
];
`);

		expect(found).toStrictEqual([
			["shell", "./shell.tsx"],
			["app", "./pages/app).tsx"],
		]);
	});

	it("gives no module for a route whose id or options the file does not spell out, or of another package", () => {
		const found = modules(`${head}import { route } from "other";
const id = "computed";
export default [
	page(id, "/a", { client: () => import("./a.tsx") }),
	page("either", "/b", flag ? { client: () => import("./b.tsx") } : { client: () => import("./c.tsx") }),
	page("spread", "/d", { ...options }),
	route("other", "/e", { client: () => import("./e.tsx") }),
];
`);

		expect(found).toStrictEqual([]);
	});

	it("gives no module for an id that two route calls have", () => {
		// Why: the file exports one of the two lists, and only a run of the file tells which.
		const found =
			modules(`${head}const a = page("variant", "/v", { client: () => import("./a.tsx") });
const b = page("variant", "/v", { server: () => import("./b.tsx") });
export default [a, page("one", "/one", { client: () => import("./one.tsx") })];
`);

		expect(found).toStrictEqual([["one", "./one.tsx"]]);
	});
});
