import { describe, expect, expectTypeOf, it } from "vitest";

import { EbiError } from "./errors.js";
import { buildHref, searchRecord, searchString, routeSearch } from "./href.js";
import type { ParamNames, PathParams } from "./href.js";
import { layout, matchRoutes, route } from "./routes.js";
import type { StandardSchemaV1 } from "./standard-schema.js";

async function client() {
	return { default: null };
}

/** A tiny Standard Schema: `tab` is one of two values, with a default. */
const tabSchema: StandardSchemaV1<{ tab?: "logs" | "traffic" }, { tab: "logs" | "traffic" }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: (value) => {
			const tab = typeof value === "object" && value != null ? Reflect.get(value, "tab") : null;
			if (tab == null) {
				return { value: { tab: "logs" } };
			}
			return tab === "logs" || tab === "traffic"
				? { value: { tab } }
				: { issues: [{ message: "tab must be logs or traffic" }] };
		},
	},
};

const routes = [
	layout("shell", { server: client }, [
		route("endpoint", "/endpoints/:endpointId", { client, search: tabSchema }),
		route("files", "/files/*", { client }),
	]),
] as const;

describe("buildHref", () => {
	it("fills params, encodes them, and appends search and hash", () => {
		expect(
			buildHref("/endpoints/:endpointId", {
				params: { endpointId: "ep 1/x" },
				search: { tab: "logs", empty: null, many: [1, 2] },
				hash: "#top",
			}),
		).toBe("/endpoints/ep%201%2Fx?tab=logs&many=1&many=2#top");
	});

	it("keeps the slashes of a splat and encodes each segment", () => {
		expect(buildHref("/files/*", { params: { "*": "a b/c" } })).toBe("/files/a%20b/c");
	});

	it("throws a coded error for a missing param", () => {
		expect(() => buildHref("/endpoints/:endpointId")).toThrow(EbiError);
		expect(() => buildHref("/endpoints/:endpointId")).toThrow(/EBI_HREF_PARAM_MISSING/u);
	});

	it("gives / for the root", () => {
		expect(buildHref("/")).toBe("/");
	});
});

describe("search params", () => {
	it("round-trips repeated params as arrays", () => {
		expect(searchRecord("?a=1&b=2&a=3")).toStrictEqual({ a: ["1", "3"], b: "2" });
		expect(searchString({ a: ["1", "3"], b: "2" })).toBe("a=1&a=3&b=2");
	});

	it("validates with the page's schema, with its default", () => {
		const page = matchRoutes(routes, "/endpoints/ep_1")?.at(-1)?.route;

		expect(page == null ? null : routeSearch(page, "")).toStrictEqual({ tab: "logs" });
		expect(page == null ? null : routeSearch(page, "?tab=traffic")).toStrictEqual({
			tab: "traffic",
		});
		expect(() => (page == null ? null : routeSearch(page, "?tab=nope"))).toThrow(
			/EBI_SEARCH_INVALID/u,
		);
	});
});

describe("matchRoutes keys", () => {
	it("keys a page with a search schema by its sorted query", () => {
		expect(matchRoutes(routes, "/endpoints/ep_1?z=1&tab=logs")?.at(-1)?.key).toBe(
			"endpoint@/endpoints/ep_1?tab=logs&z=1",
		);
	});

	it('keys a `key: "page"` layout by the page URL, and a shared layout by its id', () => {
		const table = [
			layout("root", {}, [
				layout("legal", { key: "page" }, [route("tos", "/legal/:doc", { client })]),
			]),
		];

		expect(matchRoutes(table, "/legal/tos?x=1")?.map((match) => match.key)).toStrictEqual([
			"root",
			"legal@/legal/tos",
			"tos@/legal/tos",
		]);
	});

	it("ignores the query of a page with no search schema", () => {
		expect(matchRoutes(routes, "/files/a?x=1")?.at(-1)?.key).toBe("files@/files/a");
	});
});

describe("types", () => {
	it("reads param names from a path pattern", () => {
		expectTypeOf<ParamNames<"/orgs/:orgId/endpoints/:endpointId">>().toEqualTypeOf<
			"orgId" | "endpointId"
		>();
		expectTypeOf<ParamNames<"/files/*">>().toEqualTypeOf<"*">();
		expectTypeOf<PathParams<"/a/:b">>().toEqualTypeOf<Record<"b", string>>();
	});

	it("keeps each page's id, path, and schema in the route type", () => {
		const page = routes[0].children[0];

		expectTypeOf(page.id).toEqualTypeOf<"endpoint">();
		expectTypeOf(page.path).toEqualTypeOf<"/endpoints/:endpointId">();
	});

	it("types a route's prefetch params and search from its path and schema", () => {
		route("typed", "/endpoints/:endpointId", {
			client,
			search: tabSchema,
			prefetch: ({ params, search }) => {
				expectTypeOf(params).toEqualTypeOf<Record<"endpointId", string>>();
				expectTypeOf(search).toEqualTypeOf<{ tab: "logs" | "traffic" }>();
			},
		});
	});
});
