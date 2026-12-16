import { describe, expect, it } from "vitest";

import { EbiError } from "./errors.js";
import { assertDropped, rootPrefetchWarnings, routeManifest, validateRoutes } from "./manifest.js";
import {
	compileRoutes,
	layout,
	matchPath,
	matchRoutes,
	resource,
	route,
	segmentFile,
	staticPaths,
} from "./routes.js";
import type { RouteDef } from "./routes.js";

async function server() {
	return { default: null };
}

async function client() {
	return { default: null };
}

const routes = [
	layout("root", { server }, [
		route("home", "/", { server, prerender: true }),
		layout("shell", { server }, [
			route("endpoints", "/endpoints", { client, prerender: true, prefetch: () => undefined }),
			route("endpoint-new", "/endpoints/new", { client }),
			route("endpoint", "/endpoints/:endpointId", { client, prerender: true }),
		]),
	]),
];

describe("matchRoutes", () => {
	it("returns each layout, then the page, with the page's params only", () => {
		const matches = matchRoutes(routes, "/endpoints/ep_1");

		expect(matches?.map((match) => match.key)).toStrictEqual([
			"root",
			"shell",
			"endpoint@/endpoints/ep_1",
		]);
		expect(matches?.map((match) => match.params)).toStrictEqual([{}, {}, { endpointId: "ep_1" }]);
	});

	it("takes the first route in definition order when two patterns match", () => {
		expect(matchRoutes(routes, "/endpoints/new")?.at(-1)?.route.id).toBe("endpoint-new");
	});

	it("decodes a param", () => {
		expect(matchRoutes(routes, "/endpoints/a%20b")?.at(-1)?.params).toStrictEqual({
			endpointId: "a b",
		});
	});

	it("gives two URLs of one route two segment keys, and their layouts one key", () => {
		const first = matchRoutes(routes, "/endpoints/one")?.map((match) => match.key);
		const second = matchRoutes(routes, "/endpoints/two")?.map((match) => match.key);

		expect(first?.slice(0, 2)).toStrictEqual(second?.slice(0, 2));
		expect(first?.at(-1)).not.toBe(second?.at(-1));
	});

	it("keys a dynamic server page by its sorted query, and a prerendered or client page by its path", () => {
		const table = [
			route("dynamic", "/dynamic", { server }),
			route("dynamic-param", "/dynamic/:id", { server }),
			route("prerendered", "/prerendered", { server, prerender: true }),
			route("browser", "/browser", { client }),
		];
		const leafKey = (path: string) => matchRoutes(table, path)?.at(-1)?.key;

		expect(leafKey("/dynamic?z=1&a=2")).toBe("dynamic@/dynamic?a=2&z=1");
		expect(leafKey("/dynamic/x?step=codes")).toBe("dynamic-param@/dynamic/x?step=codes");
		expect(leafKey("/dynamic?")).toBe("dynamic@/dynamic");
		expect(leafKey("/prerendered?z=1")).toBe("prerendered@/prerendered");
		expect(leafKey("/browser?z=1")).toBe("browser@/browser");
	});

	it("returns undefined for a URL with no route", () => {
		expect(matchRoutes(routes, "/nope/deeper")).toBeUndefined();
	});

	it("lets an earlier pattern win over a later static path that it also matches", () => {
		const table = [
			route("any", "/a/:x", { server }),
			route("exact", "/a/b", { server }),
			route("other", "/c", { server }),
		];
		const match = compileRoutes(table);

		expect(match("/a/b")?.at(-1)?.route.id).toBe("any");
		expect(match("/c/")?.at(-1)?.key).toBe("other@/c/");
	});

	it("matches a static path in the spelling of a request, with one segment key", () => {
		const match = compileRoutes([
			route("cafe", "/café", { server }),
			route("list", "/a list/{x}", { server }),
			route("series", "/series/[v2]", { server }),
			route("pipe", "/a|b", { server }),
			route("drinks", "/hot drinks|tea", { server }),
		]);

		// Why: a browser and `new URL().pathname` never give `/café`.
		expect(match("/caf%C3%A9")?.at(-1)?.key).toBe("cafe@/café");
		expect(match("/caf%C3%A9")).toBe(match("/café"));
		expect(match(new URL("http://ebi.test/a list/{x}").pathname)?.at(-1)?.route.id).toBe("list");
		// Why not `%5B`: a browser keeps `[` in a path, so a request has the spelling of the table.
		expect(match(new URL("http://ebi.test/series/[v2]").pathname)?.at(-1)?.route.id).toBe("series");
		// Why `|` stays: the URL parser of Node.js and Firefox keeps it in a path.
		expect(
			["/a|b", new URL("http://ebi.test/hot drinks|tea").pathname].map(
				(path) => match(path)?.at(-1)?.route.id,
			),
		).toStrictEqual(["pipe", "drinks"]);
	});

	it("gives one segment key for a static path in each spelling, with or without a query", () => {
		const match = compileRoutes([route("cafe", "/café", { server })]);
		const keyOf = (path: string): string | undefined => match(path)?.at(-1)?.key;

		// Why `?&`: the server leaves out an empty query, so it asks for the key of the path alone.
		expect(keyOf("/caf%C3%A9?&")).toBe(keyOf("/caf%C3%A9"));
		expect(keyOf("/caf%C3%A9?b=2&a=1")).toBe("cafe@/café?a=1&b=2");
		expect(keyOf("/café?b=2&a=1")).toBe("cafe@/café?a=1&b=2");
	});

	it("compiles a path with half of a surrogate pair and a param with a non-ASCII name", () => {
		const match = compileRoutes([
			route("half", "/a\uD83D", { server }),
			route("year", "/:año/report", { server }),
		]);

		// Why: no request has half of a pair, so the path keeps its spelling and nothing throws.
		expect(match("/a\uD83D")?.at(-1)?.route.id).toBe("half");
		expect(match("/2026/report")?.at(-1)?.params).toStrictEqual({ año: "2026" });
	});

	it("matches a static part of a pattern with params in the spelling of a request", () => {
		const match = compileRoutes([route("dish", "/café/:dish", { server })]);

		expect(match("/caf%C3%A9/t%C3%A9")?.at(-1)?.params).toStrictEqual({ dish: "té" });
		expect(match("/café/té")?.at(-1)?.params).toStrictEqual({ dish: "té" });
		expect(match("/cafe/té")).toBeUndefined();
	});

	it("keeps an escape of a pattern, so two patterns that differ by one stay two pages", () => {
		const match = compileRoutes([
			route("tilde", "/~ana", { server }),
			route("escape", "/%7Eana", { server }),
			route("encoded", "/caf%C3%A9", { server }),
			route("plain", "/café", { server }),
		]);

		expect(match("/~ana")?.at(-1)?.route.id).toBe("tilde");
		expect(match("/%7Eana")?.at(-1)?.route.id).toBe("escape");
		// Why `encoded`: it comes first, and a request for `/café` has its spelling.
		expect(match("/caf%C3%A9")?.at(-1)?.route.id).toBe("encoded");
		expect(match("/café")?.at(-1)?.route.id).toBe("plain");
	});

	it("does not throw on a bad escape in a URL that a static part rejects", () => {
		const match = compileRoutes([
			route("pair", "/:x/a", { server }),
			route("rest", "/:x/b", { server }),
		]);

		expect(() => match("/%E0/b")).toThrow(URIError);
		expect(match("/%E0/c")).toBeUndefined();
	});

	// Why a reference: the compiled matcher must pick the same page, params, and key as the plain
	// definition, "the first page in definition order whose pattern matches".
	it("agrees with a scan in definition order over many tables and URLs", () => {
		const reference = (table: readonly RouteDef[], path: string) => {
			const [beforeHash = ""] = path.split("#", 1);
			const mark = beforeHash.indexOf("?");
			const pathname = mark === -1 ? beforeHash : beforeHash.slice(0, mark);
			const query = mark === -1 ? "" : beforeHash.slice(mark + 1);
			const chains: RouteDef[][] = [];
			const collect = (list: readonly RouteDef[], parents: RouteDef[]) => {
				for (const item of list) {
					if (item.children == null) {
						chains.push([...parents, item]);
					} else {
						collect(item.children, [...parents, item]);
					}
				}
			};
			collect(table, []);
			for (const chain of chains) {
				const page = chain.at(-1);
				const params = page?.path == null ? undefined : matchPath(page.path, pathname);
				if (page != null && params != null) {
					const sorted = new URLSearchParams(query);
					sorted.sort();
					// A server page reads the query in its loader, unless it is prerendered.
					const keysQuery =
						page.search != null ||
						(page.server != null && page.kind !== "resource" && page.prerender !== true);
					const search = keysQuery && sorted.size > 0 ? `?${sorted.toString()}` : "";
					return chain.map((item) =>
						item === page
							? { id: item.id, params, key: `${item.id}@${pathname}${search}` }
							: { id: item.id, params: {}, key: item.id },
					);
				}
			}
			return null;
		};
		// A seeded Park-Miller generator, so a failure repeats. Why the high bits: the low bits of
		// such a generator repeat with a short period.
		let seed = 7;
		const next = (size: number) => {
			seed = (seed * 48_271) % 2_147_483_647;
			return Math.floor((seed / 2_147_483_647) * size);
		};
		const pick = <T>(list: readonly T[]): T => list[next(list.length)] as T;
		const words = ["a", "b"];
		const schema = {
			"~standard": { version: 1, vendor: "test", validate: (value: unknown) => ({ value }) },
		} as const;
		const pattern = () => {
			const count = next(4);
			const parts = Array.from({ length: count }, (_, index) => {
				const kind = next(5);
				if (kind === 0 || kind === 2) {
					return `:p${index}`;
				}
				return kind === 1 && index === count - 1 ? "*" : pick(words);
			});
			return `/${parts.join("/")}${next(6) === 0 ? "/" : ""}`;
		};
		const url = () => {
			const parts = Array.from({ length: next(6) }, () => pick([...words, "x%20y", "", "q"]));
			const query = pick(["", "?", "?z=1&a=2", "?a=1#h", "#top"]);
			return `/${parts.join("/")}${query}`;
		};
		for (let table = 0; table < 200; table++) {
			let id = 0;
			const page = () =>
				next(5) === 0
					? resource(`r${id++}`, pattern(), { server: async () => ({}) })
					: route(`r${id++}`, pattern(), {
							...pick([{ server }, { server, prerender: true }, { client: server }]),
							...(next(3) === 0 ? { search: schema } : {}),
						});
			const routesTable = [
				...Array.from({ length: next(4) }, page),
				layout(`l${id++}`, { server }, Array.from({ length: 1 + next(4) }, page)),
				...Array.from({ length: next(3) }, page),
			];
			const match = compileRoutes(routesTable);
			for (let probe = 0; probe < 40; probe++) {
				const path = url();
				const expected = reference(routesTable, path);
				const actual = match(path)?.map((item) => ({
					id: item.route.id,
					params: item.params,
					key: item.key,
				}));

				expect(
					actual ?? null,
					`${path} in ${routesTable.map((item) => item.path ?? item.id).join(" ")}`,
				).toStrictEqual(expected);
			}
		}
	});
});

describe("staticPaths", () => {
	it("lists prerendered pages with no params", () => {
		expect(staticPaths(routes)).toStrictEqual(["/", "/endpoints"]);
	});

	it("leaves out a page with a splat, which is a param", () => {
		const table = [
			route("docs", "/docs/*", { server, prerender: true }),
			route("all", "/*", { server, prerender: true }),
			// Why: only a `*` at the end is a splat. The matcher reads this one as plain text.
			route("star", "/a/*/b", { server, prerender: true }),
			// Why: only a `:` at the start of a part is a param.
			route("drive", "/C:/docs", { server, prerender: true }),
		];

		expect(staticPaths(table)).toStrictEqual(["/a/*/b", "/C:/docs"]);
	});
});

describe("segmentFile", () => {
	it("gives each key a different file name with no reserved URL character", () => {
		const directory = "/assets/ebi/build/";
		const one = segmentFile("endpoint@/endpoints/a", { directory });

		expect(one).not.toBe(segmentFile("endpoint@/endpoints/b", { directory }));
		expect(one.startsWith(directory)).toBe(true);
		expect(one.slice(directory.length)).not.toMatch(/[/?#%@]/u);
	});

	it("keeps a long key's file name under the file system limit, and unique", () => {
		// A real ngrok.com press-release path: its key encodes to more than 255 bytes.
		const path = `/press-releases/${"check-out-the-pitch-deck-".repeat(8)}`;
		const directory = "/assets/ebi/build/";
		const one = segmentFile(`routes${path}@${path}a`, { directory });
		const two = segmentFile(`routes${path}@${path}b`, { directory });

		expect(one.slice(directory.length).length).toBeLessThanOrEqual(255);
		expect(one).not.toBe(two);
	});
});

describe("assertDropped", () => {
	const load = async () => ({ default: () => null });

	it("throws for a module the build must drop, at any depth", () => {
		const table: RouteDef[] = [
			{ id: "root", server: load, children: [{ id: "page", path: "/", client: load }] },
		];

		expect(() => {
			assertDropped(table, "client");
		}).toThrow(/EBI_ROUTE_IMPORT_FORM[^]*`page`/u);
	});

	it("passes a table whose dropped side is `true`", () => {
		const table: RouteDef[] = [
			{ id: "root", server: true, children: [{ id: "page", path: "/", client: load }] },
		];

		expect(() => {
			assertDropped(table, "server");
		}).not.toThrow();
	});

	it("passes a client route whose module facts the rsc build wrote", () => {
		const table: RouteDef[] = [
			{
				id: "root",
				server: load,
				children: [{ id: "page", path: "/", client: { exports: ["default"] } }],
			},
		];

		expect(() => {
			assertDropped(table, "client");
		}).not.toThrow();
	});

	it("throws for an eager import promise on the dropped side", () => {
		const table: RouteDef[] = [
			{ id: "page", path: "/", client: load, server: Promise.resolve() as never },
		];

		expect(() => {
			assertDropped(table, "server");
		}).toThrow(/EBI_ROUTE_IMPORT_FORM[^]*`page`/u);
	});

	it("throws for a `true` that the app wrote on the kept side", () => {
		const table: RouteDef[] = [{ id: "root", server: true, children: [] }];

		expect(() => {
			assertDropped(table, "client");
		}).toThrow(/EBI_ROUTE_IMPORT_FORM[^]*`root`: its `server` option/u);
	});
});

describe("validateRoutes", () => {
	it("names the route and the code of the first problem", () => {
		const bad = [layout("root", { server }, [route("home", "/", {})])];

		expect(() => {
			validateRoutes(bad);
		}).toThrow(
			expect.objectContaining({
				code: "EBI_ROUTE_NO_MODULE",
				message: expect.stringContaining("`home`"),
			}),
		);
	});

	it("takes intent: false on a page only, also from a spread object", () => {
		const off = { intent: false } as const;
		// @ts-expect-error -- a layout takes no intent.
		const group = layout("group", { ...off, server }, []);
		// @ts-expect-error -- a resource takes no intent.
		const feed = resource("feed", "/feed", { ...off, server: async () => ({}) });

		expect([group.id, feed.id]).toStrictEqual(["group", "feed"]);
		expect(route("report", "/report", { ...off, server }).intent).toBe(false);
	});

	it("takes a client layout, and a client layout under a server layout", () => {
		const table = [
			layout("root", { client }, [route("home", "/", { client })]),
			layout("docs", { server }, [
				layout("guide", { client }, [route("page", "/docs", { server })]),
			]),
		];

		expect(() => {
			validateRoutes(table);
		}).not.toThrow();
	});

	it("rejects a layout with both modules", () => {
		const bad = [layout("root", { server, client }, [route("home", "/", { server })])];

		expect(() => {
			validateRoutes(bad);
		}).toThrow(
			expect.objectContaining({
				code: "EBI_ROUTE_BOTH_MODULES",
				message: expect.stringContaining("layout `root`"),
			}),
		);
	});

	it("rejects a layout with no module", () => {
		const bad = [layout("root", {}, [route("home", "/", { server })])];

		expect(() => {
			validateRoutes(bad);
		}).toThrow(
			expect.objectContaining({
				code: "EBI_ROUTE_NO_MODULE",
				message: expect.stringContaining("layout `root`"),
			}),
		);
	});

	it("rejects a path with the payload segment, also inside a layout", () => {
		for (const path of ["/_ebi", "/docs/_ebi", "/_ebi/:id"]) {
			expect(() => {
				validateRoutes([layout("root", { server }, [route("bad", path, { server })])]);
			}).toThrow(expect.objectContaining({ code: "EBI_ROUTE_RESERVED" }));
		}

		// Only the whole segment is reserved.
		expect(() => {
			validateRoutes([route("ok", "/_ebi-docs/x_ebi", { server })]);
		}).not.toThrow();
	});

	it("rejects a duplicate id", () => {
		const bad = [route("a", "/a", { server }), route("a", "/b", { server })];

		expect(() => {
			validateRoutes(bad);
		}).toThrow(EbiError);
	});

	it("rejects a page and a resource at the same path, in either order", () => {
		const feed = async () => ({});
		for (const bad of [
			[route("page", "/feed.xml", { server }), resource("feed", "/feed.xml", { server: feed })],
			[
				layout("root", { server }, [resource("feed", "/feed.xml", { server: feed })]),
				route("page", "/feed.xml", { server }),
			],
			// Why: a request spells both paths as `/caf%C3%A9`, so the page takes each request.
			[route("page", "/café", { server }), resource("feed", "/caf%C3%A9", { server: feed })],
		]) {
			expect(() => {
				validateRoutes(bad);
			}).toThrow(expect.objectContaining({ code: "EBI_RESOURCE_PAGE_CONFLICT" }));
		}
	});

	it("matches a resource as a leaf, and the first route in the table wins", () => {
		const table = [
			layout("root", { server }, [route("users", "/users/:id", { server })]),
			resource("me", "/users/me", { server: async () => ({}) }),
		];

		expect(matchRoutes(table, "/users/me")?.at(-1)?.route.id).toBe("users");
		expect(routeManifest(table).at(-1)).toMatchObject({ id: "me", kind: "resource", parent: null });
	});

	it("accepts a valid table", () => {
		expect(() => {
			validateRoutes(routes);
		}).not.toThrow();
	});
});

describe("rootPrefetchWarnings", () => {
	it("warns for a root layout that declares `prefetch`, and for no layout under a root or page", () => {
		const prefetch = (): void => undefined;
		const warnings = rootPrefetchWarnings([
			route("top", "/top", { server, prefetch }),
			layout("plain", { server }, [
				layout("inner", { server, prefetch }, [route("page", "/page", { server, prefetch })]),
			]),
			layout("shell", { server, prefetch }, []),
		]);

		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("The root layout `shell` declares `prefetch`");
	});
});

describe("routeManifest", () => {
	it("describes each route with its kind, parent, and params", () => {
		const manifest = routeManifest(routes);

		expect(manifest.find((item) => item.id === "endpoint")).toStrictEqual({
			id: "endpoint",
			path: "/endpoints/:endpointId",
			kind: "client",
			params: ["endpointId"],
			parent: "shell",
			prerender: true,
			prefetch: false,
		});
		expect(manifest.find((item) => item.id === "shell")?.kind).toBe("layout");
	});
});
