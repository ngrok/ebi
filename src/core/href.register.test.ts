// Checks typed links against a registered route table. Why its own file: `Register` merges for the
// whole program, so this table is the one that `href` sees in each test of this repo.
import { describe, expect, expectTypeOf, it } from "vitest";

import type { data } from "./data.js";
import { href } from "./href.js";
import { layout, route } from "./routes.js";
import type { ActionArgs, LoaderArgs, RouteProps } from "./routes.js";
import type { SearchRecord } from "./href.js";
import type { StandardSchemaV1 } from "./standard-schema.js";

async function module() {
	return { default: null };
}

const pageSchema: StandardSchemaV1<{ page?: number }, { page: number }> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: (value) => {
			const page = typeof value === "object" && value != null ? Reflect.get(value, "page") : null;
			return { value: { page: Number(page ?? 1) } };
		},
	},
};

const registered = [
	layout("root", { server: module }, [
		route("home", "/", { server: module }),
		route("endpoints", "/endpoints", { client: module, search: pageSchema }),
		route("endpoint", "/endpoints/:endpointId", { client: module }),
	]),
] as const;

declare module "./href.js" {
	// oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface.
	interface Register {
		routes: typeof registered;
	}
}

describe("href with a registered route table", () => {
	it("builds links that the table allows", () => {
		expect(href("/")).toBe("/");
		expect(href("/endpoints", { search: { page: 2 } })).toBe("/endpoints?page=2");
		expect(href("/endpoints/:endpointId", { params: { endpointId: "ep_1" } })).toBe(
			"/endpoints/ep_1",
		);
	});

	it("rejects links that the table does not allow, at compile time", () => {
		// @ts-expect-error -- no page has this path.
		expect(() => href("/nope")).not.toThrow();
		// @ts-expect-error -- the page has a param, so `params` is required.
		expect(() => href("/endpoints/:endpointId")).toThrow(/EBI_HREF_PARAM_MISSING/u);
		// @ts-expect-error -- the param is `endpointId`, not `id`.
		expect(() => href("/endpoints/:endpointId", { params: { id: "x" } })).toThrow(
			/EBI_HREF_PARAM_MISSING/u,
		);
		// @ts-expect-error -- the schema's input types `page` as a number.
		expect(href("/endpoints", { search: { page: "two" } })).toBe("/endpoints?page=two");
	});
});

describe("route-module types with a registered route table", () => {
	it("types a loader's params and search from the page", () => {
		// Why the output: the loader reads search params after the schema parsed them.
		expectTypeOf<LoaderArgs<"/endpoints">["search"]>().toEqualTypeOf<{ page: number }>();
		expectTypeOf<LoaderArgs<"/endpoints/:endpointId">["params"]>().toEqualTypeOf<
			Record<"endpointId", string>
		>();
		expectTypeOf<ActionArgs<"/endpoints/:endpointId">["params"]>().toEqualTypeOf<
			Record<"endpointId", string>
		>();
		// A page with no schema reads raw search params, also with `exactOptionalPropertyTypes`.
		expectTypeOf<LoaderArgs<"/">["search"]>().toEqualTypeOf<SearchRecord>();
		// With no path, as for a layout: no page's params or schema.
		expectTypeOf<LoaderArgs["params"]>().toEqualTypeOf<Record<string, string>>();
		expectTypeOf<LoaderArgs["search"]>().toEqualTypeOf<SearchRecord>();
		// @ts-expect-error -- no page has this path, as for `href`.
		expectTypeOf<LoaderArgs<"/endpoints/:id">>().toBeObject();
	});

	it("lets route() take a module whose loader and action name their page's params", () => {
		const typed = route("typed", "/endpoints/:endpointId", {
			server: async () => ({
				default: null,
				loader: ({ params, search }: LoaderArgs<"/endpoints/:endpointId">) => ({
					id: params.endpointId,
					search,
				}),
				action: ({ params }: ActionArgs<"/endpoints/:endpointId">) => params.endpointId,
			}),
		});

		expect(typed.id).toBe("typed");
	});

	it("types a component's data from its module: data() unwrapped, a redirect left out", () => {
		type Module = {
			loader: () => Promise<Response | ReturnType<typeof data<{ name: string }>>>;
			action: () => { saved: boolean } | Response;
		};
		type Props = RouteProps<Module, "/endpoints/:endpointId">;

		expectTypeOf<Props["loaderData"]>().toEqualTypeOf<{ name: string }>();
		expectTypeOf<Props["actionData"]>().toEqualTypeOf<{ saved: boolean } | undefined>();
		expectTypeOf<Props["params"]>().toEqualTypeOf<Record<"endpointId", string>>();
		expectTypeOf<RouteProps<{ default: unknown }>["loaderData"]>().toEqualTypeOf<undefined>();
		expectTypeOf<RouteProps<{ default: unknown }>["actionData"]>().toEqualTypeOf<undefined>();
	});

	it("unwraps React Router's data() type, as a module that imports it from react-router sees it", () => {
		type Compat = {
			loader: () => { type: "DataWithResponseInit"; data: { count: number }; init: null };
		};

		expectTypeOf<RouteProps<Compat>["loaderData"]>().toEqualTypeOf<{ count: number }>();
	});
});
