// Links and search params: each `Link` render builds its URL, each prefetch names a segment file,
// and each request and navigation to a page with a `search` schema parses its query.

// Why `dist`: `href.ts` imports `./errors.js`, which Node does not map to a `.ts` file. CI builds first.
import { buildHref, routeSearch } from "../../dist/core/href.js";
import { route, segmentFile } from "../../dist/core/routes.js";
import type { MicroCase } from "./run.ts";

const list = route("endpoints", "/endpoints", {
	server: async () => ({ default: null }),
	search: {
		"~standard": { version: 1, vendor: "bench", validate: (value: unknown) => ({ value }) },
	},
});

/** Budgets in units of the control (64 character codes summed). Local medians: 1.0, 7.4, 2.5, and 1.8. */
export const cases: MicroCase[] = [
	{ name: "href of a static page", run: () => buildHref("/endpoints"), budget: 4 },
	{
		name: "href with a param and search params",
		run: () =>
			buildHref("/endpoints/:endpointId/logs", {
				params: { endpointId: "ep_0003" },
				search: { region: "eu", page: 2 },
			}),
		budget: 20,
	},
	{
		name: "parse search params with a schema",
		run: () => routeSearch(list, "?region=eu&page=2"),
		budget: 8,
	},
	{
		name: "segment file of a page",
		run: () => segmentFile("endpoint@/endpoints/ep_0003", { directory: "/assets/ebi/1a2b3c4d/" }),
		budget: 6,
	},
];
