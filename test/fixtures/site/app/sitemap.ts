import { sitemap } from "../../../../dist/server/index.js";

/** The site's sitemap: each prerendered page with no params, less one, and the entries of a param route. */
export const loader = sitemap({
	origin: "https://example.com",
	exclude: ["/tally-shell"],
	entries: () => [
		{ path: "/items/1", lastmod: "2026-12-05" },
		{ path: "/items/a&b", lastmod: new Date(Date.UTC(2026, 11, 1)) },
		// Why: a path that the default list has already shows once.
		{ path: "/about" },
		// Why: an entry for a prerendered page with `noindex` stays out too.
		{ path: "/hidden" },
		{ path: "/hidden/" },
		{ path: "/hidden#part" },
	],
});
