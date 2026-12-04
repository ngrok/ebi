import { describe, expect, it } from "vitest";

import { splitPrefetch } from "./prefetch-chunk.js";

function split(code: string, filename = "routes.ts"): ReturnType<typeof splitPrefetch> {
	return splitPrefetch(code, {
		filename,
		isEbi: (from) => from === "@ngrok/ebi",
		chunkId: (chunk) => `./routes.ts?ebi-prefetch=${chunk.length}`,
	});
}

const head = 'import { layout, route } from "@ngrok/ebi";\n';

const source = `${head}import { api, shared } from "./api.ts";
import * as schemas from "./schemas.ts";
export default [
	layout("root", { server: () => import("./root.tsx") }, [
		route("list", "/list", { client: () => import("./list.tsx"), prefetch: ({ prefetch }) => {
			const api = 1;
			prefetch({ queryKey: [schemas.list, api] });
		} }),
		route("one", "/one/:id", { client: () => import("./one.tsx"), prefetch({ params, prefetch }) { prefetch(api.one(params.id)); } }),
		route("two", "/two", { client: () => import("./two.tsx"), prefetch: shared.plan }),
	]),
];
console.log(shared.name);
`;

describe("splitPrefetch", () => {
	it("moves each prefetch with the imports that it reads", () => {
		expect(split(source)?.chunks).toStrictEqual([
			[
				'import * as schemas from "./schemas.ts";',
				"export default (({ prefetch }) => {",
				"\t\t\tconst api = 1;",
				"\t\t\tprefetch({ queryKey: [schemas.list, api] });",
				"\t\t});",
				"",
			].join("\n"),
			'import { api } from "./api.ts";\nexport default function ({ params, prefetch }) { prefetch(api.one(params.id)); };\n',
			'import { shared } from "./api.ts";\nexport default (shared.plan);\n',
		]);
	});

	it("drops what only the moved code reads, and keeps each line in place", () => {
		const code = split(source)?.code ?? "";

		// `shared` stays for the `console.log`. The namespace import becomes `;`.
		expect(code.split("\n").slice(1, 3)).toStrictEqual([
			'import {shared} from"./api.ts";        ',
			";                                       ",
		]);
		expect(code).toMatch(/\{ client: \(\) => import\("\.\/one\.tsx"\), \.\.\.\$1\(\) +\}\),/u);
		expect(code).toContain("chunk.default?.call(this, args)");
		expect(code.indexOf("console.log")).toBe(source.indexOf("console.log"));
	});

	it("stops the build for a prefetch that reads a local that is not an import", () => {
		const options = (value: string): string =>
			`{ client: () => import("./x.tsx"), prefetch: ${value} }`;
		const closure = `${head}export default ["a"].map((id) => route(id, "/" + id, ${options("({ prefetch }) => prefetch(id)")}));\n`;
		const constant = `${head}const config = { key: "old" };\nconfig.key = "new";\nexport default [route("a", "/a", ${options("({ prefetch }) => prefetch({ queryKey: [config.key] })")})];\n`;
		const captured = `${head}export function make(id) { return route(id, "/", ${options("({ prefetch }) => prefetch({ queryKey: [arguments[0]] })")}); }\n`;

		expect(() => split(closure)).toThrow(/EBI_PREFETCH_CLOSURE.*route `\?` reads `id`/u);
		expect(() => split(constant)).toThrow(/EBI_PREFETCH_CLOSURE.*route `a` reads `config`/u);
		expect(() => split(captured)).toThrow(/EBI_PREFETCH_CLOSURE.*reads `arguments`/u);
	});

	it("leaves in place a prefetch that is not a function or a name, that uses `super`, or that is not in ebi's route options", () => {
		const keep = (value: string): string =>
			`${head}import { plan, make, enabled } from "./plan.ts";\nexport default [route("a", "/a", { client: () => import("./a.tsx"), ${value} })];\n`;

		expect(split(keep("prefetch: enabled ? plan : undefined"))).toBeUndefined();
		expect(split(keep("prefetch: make()"))).toBeUndefined();
		expect(split(keep("prefetch() { return super.toString(); }"))).toBeUndefined();
		expect(
			split(
				`${head}export function install(route, key) { return route("other", "/", { prefetch: () => key }); }\n`,
			),
		).toBeUndefined();
	});

	it("keeps an import that other code reads: in a parameter default, or in a JSX tag", () => {
		const shadowed = `${head}import { key } from "./key.ts";
function read(k = key) { const key = "inside"; return k; }
export const label = read();
export default [route("a", "/a", { client: () => import("./a.tsx"), prefetch: () => key })];
`;
		const jsx = `${head}import { Widget } from "./widget.jsx";
export const render = () => <Widget />;
export default [route("a", "/a", { client: () => import("./a.jsx"), prefetch: () => Widget.plan() })];
`;

		expect(split(shadowed)?.code).toContain('import { key } from "./key.ts";');
		expect(split(jsx, "routes.jsx")?.code).toContain('import { Widget } from "./widget.jsx";');
	});

	it("moves a shorthand prefetch, with a stub name that the file does not use", () => {
		const out = split(`${head}import { prefetch } from "./prefetch.ts";
const $0 = "$1";
export default [route("a", "/a", { client: () => import("./a.tsx"), prefetch })];
`);

		expect(out?.chunks).toStrictEqual([
			'import { prefetch } from "./prefetch.ts";\nexport default (prefetch);\n',
		]);
		expect(out?.code).toContain('import("./a.tsx"), ..._$0() })];');
	});

	it("leaves a file with no prefetch as it is", () => {
		expect(
			split(`${head}export default [route("a", "/a", { client: () => import("./a.tsx") })];`),
		).toBeUndefined();
	});
});
