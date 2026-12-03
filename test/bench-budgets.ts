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
	// Orb medians with React on demand: TTFB 4, FCP 28, LCP 68, TBT 0, INP 16, JS 1.5 KB, cold 43
	// with 1 request, prefetched 2.
	desktop: {
		ttfbMs: 25,
		fcpMs: 100,
		lcpMs: 150,
		cls: 0.01,
		tbtMs: 30,
		inpMs: 50,
		// Why 3: the page has no event handler, so it loads only the runtime, about 1.5 KB.
		jsGzipKB: 3,
		coldMs: 60,
		coldRequests: 1,
		prefetchedMs: 10,
		prefetchedRequests: 0,
	},
	// Orb medians with React on demand: TTFB 151, FCP 220, LCP 220, TBT 0, INP 16, JS 1.5 KB, cold 183
	// with 1 request, prefetched 12.
	mobile: {
		ttfbMs: 200,
		fcpMs: 300,
		lcpMs: 350,
		cls: 0.01,
		tbtMs: 80,
		inpMs: 80,
		// Why 3: the page has no event handler, so it loads only the runtime, about 1.5 KB.
		jsGzipKB: 3,
		coldMs: 250,
		coldRequests: 1,
		prefetchedMs: 25,
		prefetchedRequests: 0,
	},
};

/**
 * The most server CPU per `/endpoints` request that ebi may use, as a share of the variant that uses
 * the least, in the same desktop run. Why a ratio: the time per request changes with the runner's CPU.
 * Why 1.6: ebi measured 1.04 ms against TanStack Start's 0.76 ms (1.37×), because it renders each
 * document twice: the Flight payload, then the HTML from it.
 */
export const serverCpuVsBest = 1.6;

/**
 * The most gzip KB that a document of the large static site fixture may weigh. Why 1.2: a page is
 * 0.9 KB, and the head points to the build's list of static pages instead of holding it. The list of
 * 500 pages would add 4.4 KB to each document.
 */
export const largeSiteDocumentGzipKB = 1.2;

/**
 * The most time that a cold click (no hover) into `/deep` may take. Its module imports a chain of
 * three chunks. Why: Vite's preload helper starts the whole chain at once. Without it, each chunk
 * waits for the one before it, and the mobile click took 657 ms in place of 198 ms.
 */
export const chainBudgetMs: Record<"desktop" | "mobile", number> = { desktop: 60, mobile: 300 };
