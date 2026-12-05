// Sitemaps from the route table: a resource route's loader that writes `sitemap.xml` or a sitemap
// index. With `prerender: true` on its route, the build writes the file, so the host serves it with
// no function call.
import routes from "virtual:ebi/routes";

import { EbiError } from "../core/errors.js";
import type { RoutePath } from "../core/href.js";
import { hasParams, walkRoutes } from "../core/routes.js";
import type { RouteDef } from "../core/routes.js";
import { scope } from "./request.js";

/** One URL of a sitemap: a path of the site, and when its content last changed. */
export type SitemapEntry = {
	/** The path, with a leading `/`, such as `href("/blog/:slug", { slug })`. */
	path: string;
	/** A `Date`, or a W3C date such as `2026-12-05` or `2026-12-05T10:00:00Z`. */
	lastmod?: Date | string;
};

export type SitemapOptions = {
	/** The site's absolute origin, such as `https://ngrok.com`. */
	origin: string;
	/**
	 * Paths to leave out. A prerendered sitemap leaves out each prerendered page with `noindex` by
	 * itself; a sitemap that renders on each request does not know them.
	 */
	exclude?: readonly RoutePath[];
	/** The URLs that the default list does not have, such as each page of a route with params. */
	entries?: () => Iterable<SitemapEntry> | Promise<Iterable<SitemapEntry>>;
};

/** The most URLs in one sitemap file, from the sitemaps protocol. */
const LIMIT = 50_000;
/** A W3C date: a year, a month, a day, then a time with a zone. */
const W3C_DATE =
	/^\d{4}(?:-\d{2}(?:-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?)?)?$/u;
const XML_ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&apos;",
};

/** The origin, checked: an absolute `http:` or `https:` URL with no path. */
function siteOrigin(origin: string): string {
	const url = URL.parse(origin);
	if (url == null || !url.protocol.startsWith("http") || url.href !== `${url.origin}/`) {
		throw new EbiError({ code: "EBI_SITEMAP_ORIGIN", detail: origin });
	}
	return url.origin;
}

/** The absolute URL of `path`, checked: a path of the site, with a leading `/`. */
function urlOf(origin: string, path: string): string {
	if (!path.startsWith("/") || path.startsWith("//")) {
		throw new EbiError({ code: "EBI_SITEMAP_PATH", detail: path });
	}
	return origin + path;
}

/** The `lastmod` text, checked. A `Date` gives its ISO form. */
function lastmodOf(path: string, lastmod: Date | string): string {
	// Why the check first: `toISOString()` throws a bare `RangeError` for an invalid `Date`.
	const valid = !Number.isNaN(new Date(lastmod).getTime());
	const text = valid && lastmod instanceof Date ? lastmod.toISOString() : String(lastmod);
	if (!valid || !W3C_DATE.test(text)) {
		throw new EbiError({ code: "EBI_SITEMAP_LASTMOD", detail: `${path}: ${String(lastmod)}` });
	}
	return text;
}

function escapeXml(text: string): string {
	return text.replaceAll(/[&<>"']/gu, (char) => XML_ESCAPES[char] ?? char);
}

/** The XML file of `tag` (`urlset` or `sitemapindex`), with one `item` element for each URL. */
function xmlFile(tag: string, item: string, urls: Map<string, string | undefined>): Response {
	if (urls.size > LIMIT) {
		throw new EbiError({ code: "EBI_SITEMAP_LIMIT", detail: `${urls.size} URLs` });
	}
	let body = `<?xml version="1.0" encoding="UTF-8"?>\n<${tag} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
	for (const [url, lastmod] of urls) {
		const date = lastmod == null ? "" : `<lastmod>${lastmod}</lastmod>`;
		body += `<${item}><loc>${escapeXml(url)}</loc>${date}</${item}>\n`;
	}
	body += `</${tag}>\n`;
	return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8" } });
}

/**
 * The default URLs: each page with `prerender: true` and no params. Why only those: a prerender has
 * no session, so each one is public. A page behind a sign-in is never prerendered.
 */
export function defaultPaths(table: readonly RouteDef[]): string[] {
	const paths: string[] = [];
	for (const route of walkRoutes(table)) {
		const { path, prerender, kind } = route;
		if (prerender === true && kind !== "resource" && path != null && !hasParams(path)) {
			paths.push(path);
		}
	}
	return paths;
}

/**
 * A loader that writes the site's `sitemap.xml`: each prerendered page with no params, then each of
 * `entries`, less `exclude`. With `prerender: true` on its route, it also leaves out each prerendered
 * page whose `robots` tag or `X-Robots-Tag` header says `noindex`. It escapes the URLs, drops repeats, and fails the build for a
 * relative origin, a path with no leading `/`, a `lastmod` that is not a date, or more than 50,000
 * URLs.
 *
 * @example
 * // app/sitemap.ts, with resource("sitemap", "/sitemap.xml", { server: ..., prerender: true })
 * export const loader = sitemap({
 * 	origin: "https://ngrok.com",
 * 	exclude: ["/sign-in"],
 * 	entries: async () =>
 * 		(await posts()).map((post) => ({ path: href("/blog/:slug", { slug: post.slug }), lastmod: post.date })),
 * });
 */
export function sitemap(options: SitemapOptions): () => Promise<Response> {
	return async () => {
		const origin = siteOrigin(options.origin);
		// Why the build's record: a page that came out with `noindex` must not be in the sitemap.
		const excluded = new Set<string>([
			...(options.exclude ?? []),
			...(scope.getStore()?.prerender?.noindex ?? []),
		]);
		const urls = new Map<string, string | undefined>();
		for (const path of defaultPaths(routes)) {
			if (!excluded.has(path)) {
				urls.set(urlOf(origin, path), undefined);
			}
		}
		for (const { path, lastmod } of (await options.entries?.()) ?? []) {
			if (!excluded.has(path)) {
				urls.set(urlOf(origin, path), lastmod == null ? undefined : lastmodOf(path, lastmod));
			}
		}
		return xmlFile("urlset", "url", urls);
	};
}

/**
 * A loader that writes a sitemap index, which lists other sitemaps: for a site with more than 50,000
 * URLs, or with a sitemap for each app.
 *
 * @example
 * export const loader = sitemapIndex({ origin: "https://ngrok.com", sitemaps: ["/blog/sitemap.xml", "/docs/sitemap.xml"] });
 */
export function sitemapIndex({
	origin,
	sitemaps,
}: {
	origin: string;
	sitemaps: readonly string[];
}): () => Response {
	return () => {
		const site = siteOrigin(origin);
		return xmlFile(
			"sitemapindex",
			"sitemap",
			new Map(sitemaps.map((path) => [urlOf(site, path), undefined])),
		);
	};
}
