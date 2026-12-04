import { describe, expect, it } from "vitest";

import { routeManifest } from "./manifest.js";
import { compileRoutes, route } from "./routes.js";
import type { RouteDef } from "./routes.js";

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

	it("names a param one time when the path has its name two times", () => {
		const twice = [route("file", "/:*/*", { server: true })];

		expect(routeManifest(twice)[0]?.params).toStrictEqual(["*"]);
		expect(compileRoutes(twice)("/head/tail")?.at(-1)?.params).toStrictEqual({ "*": "tail" });
	});

	it("gives a layout no params, also when it has a path", () => {
		const withLayout: RouteDef[] = [
			{
				id: "shell",
				server: true,
				path: "/:team/*",
				children: [route("home", "/", { server: true })],
			},
		];

		expect(routeManifest(withLayout)[0]?.params).toStrictEqual([]);
		expect(compileRoutes(withLayout)("/")?.[0]?.params).toStrictEqual({});
	});
});
