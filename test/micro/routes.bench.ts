// Route matching: each request and each navigation, and each intent prefetch, runs it.
// The table has the shape and size of a large dashboard: 20 static pages and 30 resources, each
// with a list, a create page, a detail page, and 3 detail tabs (200 pages).

import { compileRoutes, layout, route } from "../../src/core/routes.ts";
import type { RouteDef } from "../../src/core/routes.ts";
import type { MicroCase } from "./run.ts";

async function server() {
	return { default: null };
}

const search = {
	"~standard": { version: 1, vendor: "bench", validate: (value: unknown) => ({ value }) },
} as const;

const resources = Array.from({ length: 30 }, (_, index) => `resource${index}`);
const routes: RouteDef[] = [
	layout("root", { server }, [
		...Array.from({ length: 20 }, (_, index) => route(`page${index}`, `/page${index}`, { server })),
		layout(
			"shell",
			{ server },
			resources.flatMap((name) => [
				route(`${name}-list`, `/${name}`, { server, search }),
				route(`${name}-new`, `/${name}/new`, { server }),
				route(`${name}-detail`, `/${name}/:id`, { server }),
				...["settings", "logs", "metrics"].map((tab) =>
					route(`${name}-${tab}`, `/${name}/:id/${tab}`, { server }),
				),
			]),
		),
	]),
];

const match = compileRoutes(routes);
const last = resources.at(-1) ?? "";

/**
 * Budgets in units of the control (64 character codes summed). Local medians: 0.2, 7, 7, and 1.1.
 * The scan before `compileRoutes` measured 38, 640, 520, and 400.
 */
export const cases: MicroCase[] = [
	{ name: "match a static page", run: () => match("/page19"), budget: 1 },
	{
		name: "match the last page with a param",
		run: () => match(`/${last}/r_1/metrics`),
		budget: 12,
	},
	{ name: "match a page with a search schema", run: () => match(`/${last}?z=1&a=2`), budget: 12 },
	{ name: "match no page", run: () => match("/nope/nope/nope/nope"), budget: 3 },
];
