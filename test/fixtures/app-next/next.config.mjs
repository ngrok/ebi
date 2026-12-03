// The Next.js 16 baseline for `test/bench.ts`: the same pages as the app fixture, with Next's instant
// navigation setup. Cache Components prerenders each route's shell, and Partial Prefetching
// prefetches that shell for each link in the viewport. The data is per request, as a dashboard's
// API data is, so it streams into a Suspense hole.
export default {
	cacheComponents: true,
	partialPrefetching: true,
	distDir: "build",
	// Why: the other variants send each response with no compression, so Next does too.
	compress: false,
	// Why: the bench reads the response sizes, and Next adds a header that no other variant sends.
	poweredByHeader: false,
};
