import {
	matchPath as rrMatchPath,
	matchRoutes as rrMatchRoutes,
	parsePath as rrParsePath,
} from "react-router";
import type { PathPattern as RrPathPattern, RouteObject as RrRouteObject } from "react-router";
import { describe, expect, it } from "vitest";

import { matchPath, matchRoutes, parsePath } from "./match.ts";

/** A route tree for a check. Why not `RouteObject`: two checks pass trees that React Router rejects. */
type Tree = {
	id?: string | undefined;
	path?: string | undefined;
	index?: boolean | undefined;
	caseSensitive?: boolean | undefined;
	children?: Tree[] | undefined;
};

// Each check compares with the installed React Router 8.5.3, so the expected value does not come
// from the code under test.

/** The matched routes' paths, params, and pathnames, or the error that the tree throws. */
function shape(
	run: () =>
		| readonly {
				route: { path?: string | undefined };
				params: unknown;
				pathname: string;
				pathnameBase: string;
		  }[]
		| null,
): unknown {
	try {
		return run()?.map(({ route, params, pathname, pathnameBase }) => ({
			path: route.path,
			params,
			pathname,
			pathnameBase,
		}));
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

const app: RrRouteObject[] = [
	{
		id: "root",
		path: "/",
		children: [
			{
				path: "domains",
				children: [{ index: true }, { path: ":id" }, { path: "new" }, { path: ":id/edit" }],
			},
			{ children: [{ path: "settings/*" }] },
			{ path: "lang/:lang?/about" },
			{ path: "Exact", caseSensitive: true },
			{ path: "*" },
		],
	},
];

/** Route trees and locations where a simpler matcher picks another route than React Router. */
const cases: [string, Tree[], string, (string | undefined)?][] = [
	...[
		"/",
		"/domains",
		"/domains/",
		"/domains/new",
		"/DOMAINS/new",
		"/domains/rd_1/edit",
		"/settings/a/b/",
		"/lang/about",
		"/lang/en/about",
		"/exact",
		"/Exact",
		"/domains/a%20b?x=1#h",
	].map((path): [string, Tree[], string] => [`app ${path}`, app, path]),
	["basename", app, "/app/domains/new", "/app"],
	["outside the basename", app, "/application/domains", "/app"],
	["a basename with a trailing slash", [{ path: "/" }], "/app", "/app/"],
	["an encoded slash in a param", [{ path: "files/:id" }, { path: "*" }], "/files/a%2fb"],
	["an encoded slash is not a separator", [{ path: "files/a/b" }], "/files/a%2Fb"],
	["a malformed escape", [{ path: ":a/:b" }], "/a%20b/%zz"],
	[
		"a partial param loses to a static part",
		[{ path: ":name.json" }, { path: "manifest.json" }],
		"/manifest.json",
	],
	["a partial param keeps its suffix", [{ path: ":name.json" }], "/data.csv"],
	["an optional partial param", [{ path: ":lang?-en" }], "/-en"],
	[
		"a case-sensitive child of an insensitive parent",
		[{ path: "Docs", children: [{ path: "API", caseSensitive: true }] }, { path: "*" }],
		"/docs/API",
	],
	["a child below a splat", [{ path: "files/*", children: [{ path: "new" }] }], "/files/new"],
	[
		"an absolute child under an optional parent",
		[{ path: "a?", children: [{ path: "/b" }] }],
		"/a/b",
	],
	["an invalid absolute child", [{ path: "/a", children: [{ path: "/b" }] }], "/a/b"],
	[
		"an absolute child with its parent's path",
		[{ path: "/users", children: [{ path: "/users" }] }],
		"/users",
	],
	[
		"sibling order across optional parts",
		[{ path: ":a?", children: [{ path: ":b/x" }, { path: "x" }] }],
		"/v/x",
	],
	["a configured trailing slash", [{ path: "docs" }, { path: "docs/" }], "/docs"],
	["an actual trailing slash", [{ path: "docs" }], "/docs/"],
	["an empty splat", [{ path: "docs/*" }], "/docs/"],
	["a double slash", [{ path: "a/b" }], "/a//b"],
	["a relative location", [{ path: "docs" }], "docs"],
	["an index route with children", [{ path: "a", index: true, children: [{ path: "b" }] }], "/a/b"],
	["Unicode case folding", [{ path: "Σ" }], "/ς"],
];

describe("matchRoutes", () => {
	it.for(cases)("matches React Router: %s", ([, tree, at, basename]) => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- two trees are invalid on purpose, so both matchers must throw.
		const routes = tree as RrRouteObject[];

		expect(shape(() => matchRoutes(routes, at, basename))).toStrictEqual(
			shape(() => rrMatchRoutes(routes, at, basename)),
		);
	});

	it("gives each match the params of the whole chain, and returns the routes it got", () => {
		const matches = matchRoutes(app, "/domains/rd_1");

		expect(new Set(matches?.map((match) => match.params)).size).toBe(1);
		expect(matches?.[0]?.route).toBe(app[0]);
	});

	it("skips a hole in a sparse route array", () => {
		const sparse: RrRouteObject[] = [];
		sparse[1] = { path: "docs" };

		expect(shape(() => matchRoutes(sparse, "/docs"))).toStrictEqual(
			shape(() => rrMatchRoutes(sparse, "/docs")),
		);
	});

	it("takes a location object", () => {
		expect(matchRoutes(app, { pathname: "/domains/new", search: "?q=1" })?.length).toBe(3);
	});
});

describe("matchPath", () => {
	const patterns: [string | RrPathPattern, string][] = [
		[{ path: "/docs", end: false }, "/docs/guide"],
		["/docs/:id?", "/docs"],
		["/docs/*", "/docs/a/"],
		["/users/:id", "/users/%zz"],
		[{ path: "/Docs", caseSensitive: true }, "/docs"],
		["/users/:id", "/users/7"],
		["/files/:name.json", "/files/data.json"],
	];

	it.each(patterns)("matches React Router: %j on %s", (pattern, pathname) => {
		expect(matchPath(pattern, pathname)).toStrictEqual(rrMatchPath(pattern, pathname));
	});
});

describe("parsePath", () => {
	it.each(["/a?b#c?d", "?b", "", "#x", "/a%20b?"])("matches React Router: %j", (path) => {
		expect(parsePath(path)).toStrictEqual(rrParsePath(path));
	});
});
