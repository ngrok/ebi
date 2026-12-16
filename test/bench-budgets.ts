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
	| "jsGzipBytes"
	| "coldMs"
	| "coldRequests"
	| "prefetchedMs"
	| "prefetchedRequests";

/**
 * The room over the measured bytes of the first-load JS, for all changes together and not for each
 * one: the change that goes past it measures again and names its bytes. Why not 0: a change with no
 * feature, such as a rename, moves the gzip size by a few bytes. Why 50 B: the smallest change that
 * the history below names is 56 B, so each such change must raise the budget. A branch that changes
 * a `jsGzipBytes` line must name the bytes that it measures: `test/bench.ts --base` fails otherwise.
 * Keep the form `jsGzipBytes: <bytes> + JS_ALLOWANCE_BYTES`; the check reads it from the text.
 */
const JS_ALLOWANCE_BYTES = 50;

export const budgets: Record<"desktop" | "mobile", Record<Metric, number>> = {
	// CI medians: TTFB 3, FCP 32, LCP 316 (before the PPR reveal fix), TBT 0, INP 16, cold 36, prefetched 17.
	desktop: {
		ttfbMs: 25,
		fcpMs: 100,
		lcpMs: 150,
		cls: 0.01,
		tbtMs: 30,
		inpMs: 50,
		// Why 91.5: the browser no longer loads the error catalog (91.5 → 90.0 KB), and the compiled
		// route matcher adds 0.7 KB. The matcher makes each match 100 to 200 times faster on a table of
		// 200 pages, and a navigation matches up to four times. Why 92: auth redirects add 0.5 KB
		// (#43), so a 401 or a login redirect loads the document instead of failing in place. Why 92.5:
		// segment owners add 0.4 KB (#49). Each page has one owner, so back after an action shows new
		// data, a hover cannot cancel a click, and back fills a PPR page's holes. Why 92.8: late
		// hydration with the document's first page, the navigation store, and its settle at commit add
		// 0.4 KB (#76), so an island keeps its typed input and a submit shows its pending state. Why
		// 93.6: scroll restoration adds 0.8 KB, so back and forward restore each visit's offset, also
		// after a reload, and a link opens at its fragment, also when a PPR hole renders it. Why 93.7:
		// `preventScrollReset` adds 0.1 KB, so a link or `navigate()` keeps the offset, also through a
		// redirect. Why 94.5: the router renders the page's head tags, 0.8 KB, so a page has one title
		// after each navigation, and a page whose query misses the budget keeps its title in the server
		// HTML. Why 94.6: the status of an action's answer that is not Flight adds 0.1 KB (96,738 →
		// 96,843 bytes), so a 403, 405, or 500 shows the route's boundary and a 2xx leaves the page.
		// Why 94.7: a page's payload URL at its own path adds 0.1 KB (96,889 → 96,984 bytes), so a
		// cookie with a page's `Path` reaches its navigation, and a trailing slash and the raw search stay.
		// Why 95.2: `useBlocker` adds 0.5 KB to the router, so a blocked link, `navigate()`, submit, or
		// back keeps the page and its history entry.
		// Why 95.4: the fixture, not ebi, grows 0.2 KB (94.46 → 94.63 KB on one ebi build). It gets its
		// own Query client and a `/who/:name` route, so the checks prove that the router uses the app's
		// client and makes one for each request. ebi's own code is the same size. Why 95.5: outlet
		// context adds 0.1 KB (11,155 → 11,255 bytes of router), so a layout passes a value to its child
		// route, as in React Router. Why 95.6: the next page reads `idle` in its own render, 0.1 KB, so
		// a page that waits for `idle` keeps the old page in place of a fallback (#98). Why 96.3: each
		// route's `prefetch` moves to its own chunk (#136). The route table gets a stub for each, and the
		// router loads the chunks when the browser is idle after hydration, about 0.7 KB for the
		// fixture's four chunks. They load after the first paint, so a click with no hover does not wait
		// for its chunk. An app whose `prefetch` imports an API client gains more: the dashboard port's
		// router chunk goes from 205.6 to 22.7 KB. Why 96.4: `intent: false` adds 56 B of router
		// (11,900 → 11,956 bytes), so a page with a costly loader runs it only on the click. Why 97.5: `useRevalidator` and the revalidation after
		// an action add 1.1 KB to the bench's JS (1.4 KB of router, 12,029 → 13,459 bytes), so a page's layouts show the data that
		// its action changed, as in React Router. A revalidation is a quiet navigation, so the router's
		// one navigation order decides which answer shows, and a POST to another page commits at its
		// URL. A form submit sends after the writes on their way, so each action's reload lands and the
		// newest answer shows. Why 97.7: the browser reads a PPR document's layouts from the build's
		// Flight text and its queries from JSON text, 0.3 KB. A request then renders nothing to Flight
		// (see `serverCpuVsBase`). Why 97.8: the tags that a request writes into a PPR shell add 0.1 KB.
		// The router leaves a link that React does not move to the head in its segment, and gives React
		// a number `content` as text, so the shell hydrates with no new render and no second tag. Why
		// 97.9: `fetcher.load` and the form submit that `useSubmit` shares add 0.1 KB to `useFetcher` and
		// the router, so a fetcher reads a resource route and code submits as a form does. Why 98: a
		// click with no hover starts its data request and its module request in its own task, 73 B
		// (100,267 → 100,340 bytes). Before, each started after the frame of the click, about 10 ms
		// later. Why 100,441 B: the browser reads an answer with no segment, such as a redirect, as
		// JSON text, 54 B (100,387 → 100,441 bytes). The Flight client can leave a page with no
		// server component only after each such answer has another format (#121). Why bytes from here:
		// each machine reads the same count for a build, and a budget rounded to 0.1 KB fails a change
		// of 3 B when the count is near the next step. Why 100,510 B: a layout can be a client route,
		// 54 B (100,456 → 100,510 bytes). The router renders a client route's element itself, so a
		// client layout keeps its state. It loads the modules under a client layout together, and a
		// client route's boundary has a server route's rules. Why 100,607 B: each route waits for its
		// own queries, 57 B (100,550 → 100,607 bytes). So a layout's `prefetch` fills the document,
		// and a late query renders on the server. The 100,550 B holds the 40 B of the preloads of a
		// document's client routes, which the allowance took. Why 100,879 B: the route announcer and
		// the focus reset after a navigation, 272 B (100,607 → 100,879 bytes), so a screen reader hears
		// each new page and the next Tab starts at the top, as after a document load. The empty region
		// goes in after hydration, as a screen reader skips the text of a region that comes in with it.
		// Why 100,968 B: a static part of a route also matches in the spelling of a request, 89 B
		// (100,879 → 100,968 bytes). So `/café` matches the `/caf%C3%A9` that a browser sends, and a
		// link to it does not load a document (#229). Why 101,192 B: view transitions, 224 B (100,968 →
		// 101,192 bytes), so `<Link viewTransition>` and `navigate(to, { viewTransition: true })`
		// animate as in React Router. Not `flushSync`: it brings `react-dom`'s index into the router, 459 B.
		// Why 101,245 B: CI measures `main` at 101,223 B after #238. A prefetch drops its page when its
		// payload gets a 401, 22 B (101,223 → 101,245 bytes), so a click after a hover reads the page
		// again when the session changed (#239). Why 101,260 B: CI measures `main` at 101,260 B after
		// #264; its line named 15 B less.
		// Why 101,315 B: the router reads out a page in a task after its commit, once its PPR holes
		// fill, and the `<h1>` fallback takes its label, 55 B (101,260 → 101,315 bytes), so a screen
		// reader hears the page that stays, not a shell or a failed route's title (#232).
		jsGzipBytes: 101_315 + JS_ALLOWANCE_BYTES,
		// Why 45, not 60: a click with no hover starts its two requests in its own task (see
		// `jsGzipBytes`), and CI measured 36 and 40. It was 50 to 52 while each request started after the frame
		// of the click.
		coldMs: 45,
		coldRequests: 2,
		// Why 30, not 10: #75 reverted the instant commit of #59, which mounted the next page's DOM on
		// hover and broke forms, styles, and hydration. A redo without that DOM lowers it again.
		prefetchedMs: 30,
		prefetchedRequests: 0,
	},
	// CI medians: TTFB 151, FCP 196, LCP 196, TBT 7, INP 16, cold 180, prefetched 19.
	mobile: {
		ttfbMs: 200,
		fcpMs: 300,
		lcpMs: 350,
		cls: 0.01,
		tbtMs: 80,
		inpMs: 80,
		// Why 91.5: the browser no longer loads the error catalog (91.5 → 90.0 KB), and the compiled
		// route matcher adds 0.7 KB. The matcher makes each match 100 to 200 times faster on a table of
		// 200 pages, and a navigation matches up to four times. Why 92: auth redirects add 0.5 KB
		// (#43), so a 401 or a login redirect loads the document instead of failing in place. Why 92.5:
		// segment owners add 0.4 KB (#49). Each page has one owner, so back after an action shows new
		// data, a hover cannot cancel a click, and back fills a PPR page's holes. Why 92.8: late
		// hydration with the document's first page, the navigation store, and its settle at commit add
		// 0.4 KB (#76), so an island keeps its typed input and a submit shows its pending state. Why
		// 93.6: scroll restoration adds 0.8 KB, so back and forward restore each visit's offset, also
		// after a reload, and a link opens at its fragment, also when a PPR hole renders it. Why 93.7:
		// `preventScrollReset` adds 0.1 KB, so a link or `navigate()` keeps the offset, also through a
		// redirect. Why 94.5: the router renders the page's head tags, 0.8 KB, so a page has one title
		// after each navigation, and a page whose query misses the budget keeps its title in the server
		// HTML. Why 94.6: the status of an action's answer that is not Flight adds 0.1 KB (96,738 →
		// 96,843 bytes), so a 403, 405, or 500 shows the route's boundary and a 2xx leaves the page.
		// Why 94.7: a page's payload URL at its own path adds 0.1 KB (96,889 → 96,984 bytes), so a
		// cookie with a page's `Path` reaches its navigation, and a trailing slash and the raw search stay.
		// Why 95.2: `useBlocker` adds 0.5 KB to the router, so a blocked link, `navigate()`, submit, or
		// back keeps the page and its history entry.
		// Why 95.4: the fixture, not ebi, grows 0.2 KB (94.46 → 94.63 KB on one ebi build). It gets its
		// own Query client and a `/who/:name` route, so the checks prove that the router uses the app's
		// client and makes one for each request. ebi's own code is the same size. Why 95.5: outlet
		// context adds 0.1 KB (11,155 → 11,255 bytes of router), so a layout passes a value to its child
		// route, as in React Router. Why 95.6: the next page reads `idle` in its own render, 0.1 KB, so
		// a page that waits for `idle` keeps the old page in place of a fallback (#98). Why 96.3, 96.4,
		// 97.5, 97.7, 97.8, 97.9, 98, 100,441 B, 100,510 B, 100,607 B, 100,879 B, 100,968 B, 101,192 B, 101,245 B, 101,260 B, and 101,315 B: see desktop.
		jsGzipBytes: 101_315 + JS_ALLOWANCE_BYTES,
		// Why 215, not 250: CI measured 180 and 193 with the click's requests in its own task (see
		// desktop), and the budget is the higher one plus 10%. The run of 193 had a slower runner:
		// TanStack Start, with no change, went from 191 to 216. It was 182 to 206 before.
		coldMs: 215,
		coldRequests: 2,
		// Why over 30: #75 reverted #59's instant commit (see desktop). Why 46: on this profile a
		// slower runner moves each timing row at once, so `prefetchedVsStartMs` gates the click against
		// TanStack Start's in the same run. This ceiling still catches a regression that a faster
		// TanStack Start would hide. In 67 CI runs, TanStack Start read 17 to 36 ms, so 46 is its
		// highest plus the 10 ms of `prefetchedVsStartMs`. The ceiling then fails no run that the
		// relative gate passes on a runner seen so far. The slowest runner read ebi 42, Start 36.
		prefetchedMs: 46,
		prefetchedRequests: 0,
	},
};

/**
 * The most that ebi's prefetched click on the mobile profile may take over TanStack Start's prefetched
 * click in the same run. Why: the profile slows the CPU 4×, so the runner's speed moves each timing
 * row. In 67 CI runs ebi read 23 to 42 ms, but ebi minus TanStack Start read 0 to 6 ms, with 6 on
 * the slowest runner. With each core busy on one machine, the two moved from 40 and 39 to 89 and
 * 94 ms. Why 10: the highest difference, 6, plus a 4 ms margin. A TanStack Start version bump moves
 * this reference: whoever bumps it must check this difference again.
 */
export const prefetchedVsStartMs = 10;

/**
 * The most that ebi's Googlebot row may measure: `/endpoints` loaded with a Googlebot user agent.
 * Why: a crawler gets the bot path, which can wait for each loader before the first byte, so it must
 * not get slower with no one seeing it. TTFB here and `botFirstByteBudgetMs` guard the server's
 * path: a wait for a loader before the first byte fails them. LCP guards the paint, such as a script
 * that blocks it. The mobile budgets and desktop TTFB are the highest of three CI runs with #179 plus
 * about 10%: TTFB 3, 3, 3 on desktop, and TTFB 151, 151, 151 and LCP 208, 220, 212 on mobile. Why 10
 * ms for desktop TTFB, not 4: one runner pause of a few milliseconds would fail a 4 ms budget, and a
 * bot path that waits for a loader adds tens of ms.
 *
 * Why 92 ms for desktop LCP: the document's last byte arrives at 54 to 57 ms, and the paint after it
 * takes 7 to 28 ms. That part waits for Chrome's next frame, about 16.7 ms, and the browser reports
 * it in steps of 4 ms, so it moves by one frame with no change in the code. 92 is the usual 72, plus one frame, plus one
 * 4 ms step for a slower runner. 43 CI runs (medians of 5) read 60 ×3, 68 ×10, 72 ×25, 76 ×2,
 * 80 ×2, and 84 ×1. The old budget, 80, was less than one frame over 72, and the frame alone failed
 * it.
 */
export const botBudgets: Record<"desktop" | "mobile", { ttfbMs: number; lcpMs: number }> = {
	desktop: { ttfbMs: 10, lcpMs: 92 },
	mobile: { ttfbMs: 166, lcpMs: 242 },
};

/**
 * The most time to the first byte of `/endpoints` for the profile's Googlebot, from Node with no
 * throttle. Why apart from `botBudgets`: the mobile profile's 150 ms latency hid a 50 ms wait of the
 * server, with TTFB 152 ms either way, and this probe sees it. Why 25 ms: the server answers in 3 to
 * 5 ms, so a loader that the bot path waits for, such as the fixture API's 50 ms list, fails it.
 * Why one budget for both profiles: the server sends it, and only the user agent differs.
 */
export const botFirstByteBudgetMs = 25;

/**
 * The most instructions per `/endpoints` request that ebi may run, as a share of its merge base on
 * the same runner, counted by Valgrind in `test/bench-cpu.ts`. Why instructions, not CPU time: CPU
 * time moves with the runner. With the same code, ebi read 1.08 to 1.12 of TanStack Start's CPU time
 * on an AMD EPYC 7763 and 1.13 to 1.25 on an EPYC 9V45, and 0.942 to 1.038 of its own merge base.
 * Why 1.02: 3 counts of one build were 0.13% apart, two checkouts of the same code read 1.003,
 * and the control, the base with 10% more requests, read 1.07. The check fails when the control reads under this budget.
 */
export const serverCpuVsBase = 1.02;

/**
 * The most time that a cold click (no hover) into `/deep` may take. Its module imports a chain of
 * three chunks. Why: Vite's preload helper starts the whole chain at once. Without it, each chunk
 * waits for the one before it, and the mobile click took 657 ms in place of 198 ms.
 */
export const chainBudgetMs: Record<"desktop" | "mobile", number> = { desktop: 60, mobile: 300 };

/**
 * The most time to the first byte of a document with no PPR shell, whose one boundary takes 1 s. Why:
 * the shell goes out before its boundaries settle. When a document waited for the whole page, this
 * took 1,010 ms. Why one budget for both profiles: the server sends it, and the mobile profile
 * throttles only the browser.
 */
export const noShellFirstByteBudgetMs = 100;

/**
 * The most memory that ebi may measure in `test/bench-memory.ts`. Each is the highest of 3 runs plus
 * 10%, but for the kinds of growth, which have their own reason below.
 * - `serverHeapMB`: the server's heap after the warm-up, read when collections free no more. The
 *   3 runs each measured 24.8 MB.
 * - `serverGrowthBytes`: the slope of the heap for each request. The runs measured 19, 22, and 25 B.
 *   Why 100 and not 28: that growth is warm-up, which changes with the code that a request runs.
 *   Over 44,000 requests the heap holds still after 24,000. So a leak of about 80 B for each
 *   request is the smallest that fails.
 * - `pageHeapMB`: the page's heap after the warm-up. Each run measured 3.3 MB.
 * - `pageGrowthKB`: the slope of the page's heap for each navigation. Each run measured 1.6 KB,
 *   and the three twins measured 2.1 to 5.1 KB.
 * - `pageNodesGrowth` and `pageListenersGrowth`: the DOM nodes and event listeners that each
 *   navigation adds. Why 0: the two pages have the same count on each visit, and each run measured 0.
 *
 * Why no budget for the server's resident set size (RSS): it moves between runners with the same
 * code. 3 CI runs of one commit measured 118.7, 125.9, and 123.8 MB (issue #250). The heap and its
 * growth show a leak, and the bench reports the RSS with its parts.
 */
export const memoryBudgets = {
	serverHeapMB: 27.3,
	serverGrowthBytes: 100,
	pageHeapMB: 3.7,
	pageGrowthKB: 1.8,
	pageNodesGrowth: 0,
	pageListenersGrowth: 0,
};
