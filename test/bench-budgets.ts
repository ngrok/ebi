// The most that ebi may measure on each metric of `test/bench.ts`. `pnpm run bench --check` fails
// when the median of a run is over a budget, so a change that makes ebi slower or larger fails CI.
//
// Each timing budget is the median on a GitHub Actions `ubuntu-latest` runner plus a margin for the
// spread between runs. Counts and bytes have a small margin or none. When a change makes ebi faster,
// lower its budget in the same pull request, so that the gain stays.

export type Metric =
	| "ttfbMs"
	| "fcpMs"
	| "lcpMs"
	| "cls"
	| "tbtMs"
	| "inpMs"
	| "jsGzipKB"
	| "coldMs"
	| "coldRequests"
	| "prefetchedMs"
	| "prefetchedRequests";

export const budgets: Record<"desktop" | "mobile", Record<Metric, number>> = {
	desktop: {
		ttfbMs: 50,
		fcpMs: 300,
		lcpMs: 400,
		cls: 0.01,
		tbtMs: 50,
		inpMs: 100,
		jsGzipKB: 90,
		coldMs: 100,
		coldRequests: 2,
		prefetchedMs: 20,
		prefetchedRequests: 0,
	},
	mobile: {
		ttfbMs: 250,
		fcpMs: 1500,
		lcpMs: 2000,
		cls: 0.01,
		tbtMs: 300,
		inpMs: 300,
		jsGzipKB: 90,
		coldMs: 400,
		coldRequests: 2,
		prefetchedMs: 60,
		prefetchedRequests: 0,
	},
};
