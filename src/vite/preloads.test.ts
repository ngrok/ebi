import { describe, expect, it } from "vitest";

import { preloadsOf } from "./preloads.js";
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
		const { entry } = preloadsOf({ chunks, base: "/", routes: new Map() });

		expect(entry).toStrictEqual([
			"/assets/index-1.js",
			"/assets/router-1.js",
			"/assets/react-1.js",
		]);
	});

	it("gives a route the chunks and the styles of its module and of its `prefetch`, without the entry's chunks", () => {
		const { routes } = preloadsOf({
			chunks,
			base: "/console/",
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
				css: ["/console/assets/shell-1.css", "/console/assets/crumbs-1.css"],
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
			base: "/",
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
});
