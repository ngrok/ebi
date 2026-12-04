import { describe, expect, it } from "vitest";

import { routeManifest } from "./manifest.js";
import { compileRoutes, route } from "./routes.js";

describe("routeManifest params", () => {
	const table = [
		route("docs", "/docs/*", { server: true }),
		route("file", "/files/:bucket/*", { server: true }),
		// Why: only a `*` at the end is a splat. The matcher reads this one as plain text.
		route("star", "/a/*/b", { server: true }),
	];

	it("names the splat of a path as the param `*`, as a match of the path does", () => {
		const manifest = routeManifest(table);
		const match = compileRoutes(table);

		expect(manifest.map((item) => item.params)).toStrictEqual([["*"], ["bucket", "*"], []]);
		expect(Object.keys(match("/docs/a/b")?.at(-1)?.params ?? {})).toStrictEqual(["*"]);
		expect(Object.keys(match("/files/logs/2026/12.txt")?.at(-1)?.params ?? {})).toStrictEqual([
			"bucket",
			"*",
		]);
		expect(match("/a/*/b")?.at(-1)?.params).toStrictEqual({});
	});
});
