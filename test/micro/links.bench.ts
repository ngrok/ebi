// Links and search params: each `Link` render builds its URL, each prefetch names a segment file,
// and each request and navigation to a page with a `search` schema parses its query.

import type { buildHref, routeSearch } from "../../src/core/href.ts";
import { route, segmentFile } from "../../src/core/routes.ts";
import type { MicroCase } from "./run.ts";

// Why the build: `href.ts` imports `./errors.js`, which Node does not map to `errors.ts`, and CI
// builds before this runs. Why a variable: the checks lint and typecheck before a build.
const built = "../../dist/core/href.js";
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build of `src/core/href.ts`.
const href = (await import(built)) as {
	buildHref: typeof buildHref;
	routeSearch: typeof routeSearch;
};

const list = route("endpoints", "/endpoints", {
	server: async () => ({ default: null }),
	search: {
		"~standard": { version: 1, vendor: "bench", validate: (value: unknown) => ({ value }) },
	},
});

const repeated = `?${Array.from({ length: 256 }, () => "tag=x").join("&")}`;

/** Budgets in units of the control (64 character codes summed). Local medians: 1.0, 7.4, 3.9, 180, and 1.8. */
export const cases: MicroCase[] = [
	{ name: "href of a static page", run: () => href.buildHref("/endpoints"), budget: 4 },
	{
		name: "href with a param and search params",
		run: () =>
			href.buildHref("/endpoints/:endpointId/logs", {
				params: { endpointId: "ep_0003" },
				search: { region: "eu", page: 2 },
			}),
		budget: 20,
	},
	{
		name: "parse search params with a schema",
		run: () => href.routeSearch(list, "?region=eu&page=2"),
		budget: 8,
	},
	{
		// Why: the cost of a param that repeats must grow with its count, not with the count squared.
		name: "parse a search param that repeats 256 times",
		run: () => href.routeSearch(list, repeated),
		budget: 400,
	},
	{
		name: "segment file of a page",
		run: () => segmentFile("endpoint@/endpoints/ep_0003", { directory: "/assets/ebi/1a2b3c4d/" }),
		budget: 6,
	},
];
