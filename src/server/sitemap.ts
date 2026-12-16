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
/** The most bytes in one sitemap file, from the sitemaps protocol: 50 MiB. */
const BYTE_LIMIT = 52_428_800;
/** The most characters in one `<loc>`, from the sitemap schema. */
const LOC_LIMIT = 2048;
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
 * escape that is already there. Why no control character, C1 included: the parser drops a tab or a
 * line break with no error, and XML 1.0 has no other one. Why no `\` before the query: the parser
 * reads it as `/`, so `/\host\x` goes to another host.
 */
function urlOf(origin: string, path: string): string {
	if (
		!path.startsWith("/") ||
		path.startsWith("//") ||
		// oxlint-disable-next-line no-control-regex -- the check is for control characters.
		/[\u0000-\u001F\u007F-\u009F]/u.test(path) ||
		/^[^?#]*\\/u.test(path)
	) {
		throw new EbiError({ code: "EBI_SITEMAP_PATH", detail: JSON.stringify(path) });
	}
	// Why before the parser: it drops a space at the end with no error, and it keeps a `%` that
	// starts no escape, which the schema refuses.
	const spelled = path.replaceAll(" ", "%20").replaceAll(/%(?![\dA-Fa-f]{2})/gu, "%25");
	const url = new URL(spelled, origin);
	// Why not the path: the router matches a static path by its spelling, so `/series/[v2]` must stay.
	const hash = url.hash === "" ? "" : `#${strict(url.hash.slice(1))}`;
	return origin + url.pathname + strict(url.search) + hash;
}

/**
 * A query or a fragment that the URL parser serialized, with each character that RFC 3986 has no
 * place for as an escape. Why: the parser keeps one there, such as the `[` of `?tag[]=a` or a
 * second `#`, and the schema's `anyURI` refuses it.
 */
function strict(text: string): string {
	return text.replaceAll(
		/[^\w\-.~!$&'()*+,;=:@/?%]/gu,
		(char) => `%${(char.codePointAt(0) ?? 0).toString(16).toUpperCase()}`,
	);
}

/** Whether the parts of a `LASTMOD` match are a real date and time, such as no 30 February. */
function realDate(groups: Record<string, string | undefined>): boolean {
	const part = (name: string): number => Number(groups[name] ?? 0);
	const [year, month, day] = [part("year"), part("month"), part("day")];
	// Why a `Date`: it moves a day that the month lacks into the next month, so it differs. Why
	// `setUTCFullYear`: `Date.UTC` reads a year under 100 as a year of the 1900s.
	const date = new Date(0);
	date.setUTCFullYear(year, month - 1, day);
	return (
		// Why: the pattern takes the years 0000 to 9999, and the schema has no year 0000.
		year > 0 &&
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
 * The document that a URL names, to compare with `exclude`: with no fragment, no trailing `/`,
 * which the host redirects away, and one spelling of each escape. Why one spelling: RFC 3986 reads
 * `%c3%a9` as `%C3%A9` and `%7E` as `~`, and so does a search engine, so `exclude` takes out each
 * spelling of a URL. Why not in the list: ebi's router matches a static path by its spelling, so
 * the list keeps the spelling that the app gave.
 */
function documentOf(url: string): string {
	const document = new URL(url);
	document.hash = "";
	document.pathname = document.pathname.replace(/(?<=.)\/+$/u, "");
	return document.href.replaceAll(/%[\dA-Fa-f]{2}/gu, (escape) => {
		const char = String.fromCodePoint(Number.parseInt(escape.slice(1), 16));
		return /[\w.~-]/u.test(char) ? char : escape.toUpperCase();
	});
}

/** The `lastmod` text, checked. A `Date` gives its ISO form. */
function lastmodOf(path: string, lastmod: Date | string): string {
	// Why the check first: `toISOString()` throws a bare `RangeError` for an invalid `Date`.
	const text =
		lastmod instanceof Date && !Number.isNaN(lastmod.getTime()) ? lastmod.toISOString() : lastmod;
	// Why a `Date` too: past the year 9999 its ISO text has a sign and six digits of year, which the
	// schema refuses.
	const groups = typeof text === "string" ? LASTMOD.exec(text)?.groups : undefined;
	if (typeof text !== "string" || groups == null || !realDate(groups)) {
		throw new EbiError({ code: "EBI_SITEMAP_LASTMOD", detail: `${path}: ${String(text)}` });
	}
	return text;
}

function escapeXml(text: string): string {
	return text.replaceAll(/[&<>"']/gu, (char) => XML_ESCAPES[char] ?? char);
}

/**
 * Adds one URL to a file's list. It stops a URL that is too long for the schema's `<loc>`, and a
 * list with more URLs than the protocol allows. Why here: the read of a list stops at the limit, so
 * a later error, such as of a generator, does not replace this one. Why not in `urlOf`: a path of
 * `exclude` is in no `<loc>`.
 */
function addUrl(urls: Map<string, string | undefined>, url: string, lastmod?: string): void {
	if (url.length > LOC_LIMIT) {
		throw new EbiError({
			code: "EBI_SITEMAP_PATH",
			detail: `${url.length} characters: ${url.slice(0, 80)}`,
		});
	}
	urls.set(url, lastmod);
	if (urls.size > LIMIT) {
		throw new EbiError({ code: "EBI_SITEMAP_LIMIT", detail: "more than 50,000 URLs" });
	}
}

/** The XML file of `tag` (`urlset` or `sitemapindex`), with one `item` element for each URL. */
function xmlFile(tag: string, item: string, urls: Map<string, string | undefined>): Response {
	// Why: the schema needs one or more children, so a search engine reports an empty file.
	if (urls.size === 0) {
		throw new EbiError({ code: "EBI_SITEMAP_EMPTY", detail: `<${tag}>` });
	}
	let body = `<?xml version="1.0" encoding="UTF-8"?>\n<${tag} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;
	const end = `</${tag}>\n`;
	for (const [url, lastmod] of urls) {
		const date = lastmod == null ? "" : `<lastmod>${lastmod}</lastmod>`;
		body += `<${item}><loc>${escapeXml(url)}</loc>${date}</${item}>\n`;
		// Why the length: each URL is percent-encoded and each `lastmod` is digits and marks, so the
		// file is ASCII, and its length is its size in bytes. Why for each URL: the XML escapes can
		// grow 50,000 long URLs past the longest string that the runtime makes.
		if (body.length + end.length > BYTE_LIMIT) {
			throw new EbiError({ code: "EBI_SITEMAP_LIMIT", detail: "more than 52,428,800 bytes" });
		}
	}
	return new Response(body + end, {
		headers: { "content-type": "application/xml; charset=utf-8" },
	});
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
 * page whose `robots` tag or `X-Robots-Tag` header says `noindex`. It escapes the URLs, drops
 * repeats, and fails the build for a relative origin, a path with no leading `/`, a URL of more than
 * 2,048 characters, a `lastmod` that is not a date, no URL at all, or a file over the protocol's
 * limits: 50,000 URLs and 50 MiB.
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
		const add = (path: string, lastmod?: Date | string): void => {
			const url = urlOf(origin, path);
			if (!excluded.has(documentOf(url))) {
				addUrl(urls, url, lastmod == null ? undefined : lastmodOf(path, lastmod));
			}
		};
		for (const path of defaultPaths(routes)) {
			add(path);
		}
		for (const { path, lastmod } of (await options.entries?.()) ?? []) {
			add(path, lastmod);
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
		const urls = new Map<string, string | undefined>();
		for (const path of sitemaps) {
			addUrl(urls, urlOf(site, path));
		}
		return xmlFile("sitemapindex", "sitemap", urls);
	};
}
