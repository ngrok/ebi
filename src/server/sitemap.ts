// Sitemaps from the route table: a resource route's loader that writes `sitemap.xml` or a sitemap
// index. With `prerender: true` on its route, the build writes the file, so the host serves it with
// no function call.
import { EbiError } from "../core/errors.js";
import { hasParams, walkRoutes } from "../core/routes.js";
import type { RouteDef } from "../core/routes.js";
import { scope } from "./request.js";

/** One URL of a sitemap: a path of the site, and when its content last changed. */
export type SitemapEntry = {
	/** The path, with a leading `/`, such as `href("/blog/:slug", { params: { slug } })`. */
	path: string;
	/** A `Date`, or a date such as `2026-12-05` or a date-time such as `2026-12-05T10:00:00Z`. */
	lastmod?: Date | string;
};

export type SitemapOptions = {
	/** The site's absolute origin, such as `https://ngrok.com`. */
	origin: string;
	/**
	 * Paths to leave out, such as `/blog/draft` or a prerendered page behind a sign-in. A prerendered
	 * sitemap leaves out each prerendered page with `noindex` by itself; a sitemap that renders on
	 * each request does not know them.
	 */
	exclude?: readonly string[];
	/** The URLs that the default list does not have, such as each page of a route with params. */
	entries?: () => Iterable<SitemapEntry> | Promise<Iterable<SitemapEntry>>;
};

/** The most URLs in one sitemap file, from the sitemaps protocol. */
const LIMIT = 50_000;
/**
 * A `lastmod` that the sitemap schema takes: an `xsd:date` (`2026-12-05`) or an `xsd:dateTime` with
 * seconds and a zone (`2026-12-05T10:00:00Z`, `2026-12-05T10:00:00.5+01:00`).
 */
const LASTMOD =
	/^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})(?:T(?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})(?:\.\d+)?(?:Z|[+-](?<zoneHour>\d{2}):(?<zoneMinute>\d{2})))?$/u;
/**
 * Marks a loader of `sitemap()`. Why: the build looks for `noindex` pages, which can call a PPR
 * page's `headers`, only when a prerendered sitemap reads them. Why `Symbol.for`: the build and the
 * app can load this module twice.
 */
export const READS_NOINDEX = Symbol.for("ebi.sitemap.readsNoindex");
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

/**
 * The absolute URL of `path`, checked and serialized: a path of the site, with a leading `/`. Why the
 * URL parser: it percent-encodes a space or a non-ASCII letter, as the protocol asks, and keeps an
 * escape that is already there, so two spellings of one URL give one key. Why no control
 * character: the parser drops a tab or a line break with no error, and XML 1.0 has no other one.
 * Why no `\` before the query: the parser reads it as `/`, so `/\host\x` goes to another host.
 */
function urlOf(origin: string, path: string): string {
	if (
		!path.startsWith("/") ||
		path.startsWith("//") ||
		// oxlint-disable-next-line no-control-regex -- the check is for control characters.
		/[\u0000-\u001F\u007F]/u.test(path) ||
		/^[^?#]*\\/u.test(path)
	) {
		throw new EbiError({ code: "EBI_SITEMAP_PATH", detail: JSON.stringify(path) });
	}
	return new URL(path, origin).href;
}

/** Whether the parts of a `LASTMOD` match are a real date and time, such as no 30 February. */
function realDate(groups: Record<string, string | undefined>): boolean {
	const part = (name: string): number => Number(groups[name] ?? 0);
	const [year, month, day] = [part("year"), part("month"), part("day")];
	// Why `Date.UTC`: it moves a day that the month lacks into the next month, so it differs.
	const date = new Date(Date.UTC(year, month - 1, day));
	return (
		date.getUTCFullYear() === year &&
		date.getUTCMonth() === month - 1 &&
		date.getUTCDate() === day &&
		part("hour") < 24 &&
		part("minute") < 60 &&
		part("second") < 60 &&
		part("zoneMinute") < 60 &&
		part("zoneHour") * 60 + part("zoneMinute") <= 14 * 60
	);
}

/**
 * The document that a URL names, to compare with `exclude`: with no fragment, and no trailing `/`,
 * which the host redirects away.
 */
function documentOf(url: string): string {
	const document = new URL(url);
	document.hash = "";
	document.pathname = document.pathname.replace(/(?<=.)\/+$/u, "");
	return document.href;
}

/** The `lastmod` text, checked. A `Date` gives its ISO form. */
function lastmodOf(path: string, lastmod: Date | string): string {
	// Why the check first: `toISOString()` throws a bare `RangeError` for an invalid `Date`.
	if (lastmod instanceof Date && !Number.isNaN(lastmod.getTime())) {
		return lastmod.toISOString();
	}
	const groups = typeof lastmod === "string" ? LASTMOD.exec(lastmod)?.groups : undefined;
	if (typeof lastmod !== "string" || groups == null || !realDate(groups)) {
		throw new EbiError({ code: "EBI_SITEMAP_LASTMOD", detail: `${path}: ${String(lastmod)}` });
	}
	return lastmod;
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
 * no session, so its content is the same for each visitor. A host can still guard the page, such as
 * with app-server's `beforeStatic`, so such a page goes in `exclude`.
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
 * 		(await posts()).map((post) => ({ path: href("/blog/:slug", { params: { slug: post.slug } }), lastmod: post.date })),
 * });
 */
export function sitemap(options: SitemapOptions): () => Promise<Response> {
	const loader = async (): Promise<Response> => {
		// Why here, not at the top of the module: `@ngrok/ebi/server` must import in plain Node, such as
		// in a test that uses `redirect`, and only the ebi Vite plugin serves this module.
		const { default: routes } = await import("virtual:ebi/routes");
		const origin = siteOrigin(options.origin);
		// Why the build's record: a page that came out with `noindex` must not be in the sitemap.
		const excluded = new Set(
			[...(options.exclude ?? []), ...(scope.getStore()?.prerender?.noindex ?? [])].map((path) =>
				documentOf(urlOf(origin, path)),
			),
		);
		const urls = new Map<string, string | undefined>();
		for (const path of defaultPaths(routes)) {
			const url = urlOf(origin, path);
			if (!excluded.has(documentOf(url))) {
				urls.set(url, undefined);
			}
		}
		for (const { path, lastmod } of (await options.entries?.()) ?? []) {
			const url = urlOf(origin, path);
			if (!excluded.has(documentOf(url))) {
				urls.set(url, lastmod == null ? undefined : lastmodOf(path, lastmod));
			}
		}
		return xmlFile("urlset", "url", urls);
	};
	return Object.assign(loader, { [READS_NOINDEX]: true });
}

/**
 * A loader that writes a sitemap index, which lists other sitemaps: for a site with more than 50,000
 * URLs, or with a sitemap for each app.
 *
 * @example
 * export const loader = sitemapIndex({ origin: "https://ngrok.com", sitemaps: ["/sitemap-blog.xml", "/sitemap-docs.xml"] });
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
