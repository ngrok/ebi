import { describe, expect, it } from "vitest";

import { assetUrls, preloadsOf } from "./preloads.js";
import type { ClientChunk } from "./preloads.js";

function chunk(fileName: string, fields: Partial<ClientChunk> = {}): ClientChunk {
	return { fileName, name: "chunk", isEntry: false, moduleIds: [], imports: [], ...fields };
}

const chunks = [
	chunk("assets/index-1.js", { name: "index", isEntry: true, imports: ["assets/router-1.js"] }),
	chunk("assets/router-1.js", { imports: ["assets/react-1.js"] }),
	chunk("assets/react-1.js"),
	chunk("assets/shell-1.js", {
		moduleIds: ["/app/shell.tsx"],
		imports: ["assets/react-1.js", "assets/crumbs-1.js"],
		viteMetadata: { importedCss: new Set(["assets/shell-1.css"]) },
	}),
	chunk("assets/crumbs-1.js", {
		imports: ["assets/router-1.js"],
		viteMetadata: { importedCss: new Set(["assets/crumbs-1.css"]) },
	}),
	chunk("assets/routes-1.js", {
		moduleIds: ["/app/routes.ts?ebi-prefetch=0123456789abcdef"],
		imports: ["assets/queries-1.js"],
	}),
	chunk("assets/queries-1.js"),
	chunk("assets/other-1.js", { moduleIds: ["/app/other.tsx"] }),
];

describe("preloadsOf", () => {
	it("gives the entry with each chunk that it imports, at any depth", () => {
		const { entry } = preloadsOf({ chunks, url: (file) => `/${file}`, routes: new Map() });

		expect(entry).toStrictEqual([
			"/assets/index-1.js",
			"/assets/router-1.js",
			"/assets/react-1.js",
		]);
	});

	it("gives a route the chunks and the styles of its module and of its `prefetch`, without the entry's chunks", () => {
		const { routes } = preloadsOf({
			chunks,
			url: assetUrls({ base: "/console/" }).url,
			routes: new Map([
				["shell", { module: "/app/shell.tsx", prefetch: "0123456789abcdef" }],
				["other", { module: "/app/other.tsx" }],
			]),
		});

		expect(routes).toStrictEqual({
			shell: {
				js: [
					"/console/assets/shell-1.js",
					"/console/assets/crumbs-1.js",
					"/console/assets/routes-1.js",
					"/console/assets/queries-1.js",
				],
				// Why `crumbs` first: the shell imports it, so the shell's rules must come after its rules.
				css: ["/console/assets/crumbs-1.css", "/console/assets/shell-1.css"],
			},
			other: { js: ["/console/assets/other-1.js"], css: [] },
		});
	});

	it("gives no file for a module that the bundle does not hold, or that the entry holds", () => {
		const inEntry = [
			chunk("assets/index-1.js", { name: "index", isEntry: true, moduleIds: ["/app/home.tsx"] }),
		];
		const { routes } = preloadsOf({
			chunks: inEntry,
			url: (file) => `/${file}`,
			routes: new Map([
				["home", { module: "/app/home.tsx" }],
				["gone", { module: "/app/gone.tsx", prefetch: "ffffffffffffffff" }],
				["unresolved", {}],
			]),
		});

		expect(routes).toStrictEqual({
			home: { js: [], css: [] },
			gone: { js: [], css: [] },
			unresolved: { js: [], css: [] },
		});
	});

	it("gives a route the chunk that the router imports, when the bundler makes one that holds no module", () => {
		const { routes } = preloadsOf({
			chunks: [
				chunk("assets/seq-1.js", { moduleIds: ["/app/seq.tsx"] }),
				chunk("assets/seq-2.js", { facadeModuleId: "/app/seq.tsx", imports: ["assets/seq-1.js"] }),
			],
			url: (file) => `/${file}`,
			routes: new Map([["seq", { module: "/app/seq.tsx" }]]),
		});

		expect(routes).toStrictEqual({
			seq: { js: ["/assets/seq-2.js", "/assets/seq-1.js"], css: [] },
		});
	});
});

describe("assetUrls", () => {
	it("gives the URL of the app's `renderBuiltUrl`, and `base` with the file name without one", () => {
		const cdn = assetUrls({
			base: "/",
			renderBuiltUrl: (file) => (file.endsWith(".css") ? undefined : `https://cdn.example/${file}`),
		});

		expect(cdn.url("assets/a.js")).toBe("https://cdn.example/assets/a.js");
		expect(cdn.url("assets/a.css")).toBe("/assets/a.css");
	});

	it("gives `base` with the file name for an empty result of `renderBuiltUrl`, as plugin-rsc does", () => {
		const empty = assetUrls({ base: "/console/", renderBuiltUrl: () => "" });
		const noCode = assetUrls({ base: "/console/", renderBuiltUrl: () => ({ runtime: "" }) });

		expect(empty.url("assets/a.js")).toBe("/console/assets/a.js");
		expect(noCode.url("assets/a.js")).toBe("/console/assets/a.js");
	});

	it("writes a URL that only the running server knows as code", () => {
		const urls = assetUrls({
			base: "/",
			renderBuiltUrl: (file) => ({ runtime: `globalThis.cdn + ${JSON.stringify(file)}` }),
		});
		const code = urls.code({ entry: [urls.url("assets/a.js")], routes: {} });

		expect(code).toBe('export default {"entry":[(globalThis.cdn + "assets/a.js")],"routes":{}}\n');
	});

	it("keeps the code of a runtime URL as the app wrote it, and the id of each route", async () => {
		const urls = assetUrls({
			base: "/",
			// Why `$&`: a text replacement reads it as the text that it replaces.
			renderBuiltUrl: (file) => ({ runtime: `${JSON.stringify(file)}.replace("assets", "$&-v1")` }),
		});
		const files = { js: [urls.url("assets/a.js")], css: [] };
		const code = urls.code({
			entry: [],
			// Why these ids: a route id can be any text, such as the name of a member of
			// `Object.prototype`, or text that looks like code of the list.
			routes: Object.fromEntries([
				["__proto__", files],
				['"]:0,[(globalThis.cdn)', files],
			]),
		});
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the module that `code` writes has this shape.
		const loaded = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as {
			default: { routes: Record<string, { js: string[] }> };
		};

		expect(Object.keys(loaded.default.routes)).toStrictEqual([
			"__proto__",
			'"]:0,[(globalThis.cdn)',
		]);
		expect(Object.hasOwn(loaded.default.routes, "__proto__")).toBe(true);
		expect(Object.values(loaded.default.routes).map((route) => route.js)).toStrictEqual([
			["assets-v1/a.js"],
			["assets-v1/a.js"],
		]);
	});
});
