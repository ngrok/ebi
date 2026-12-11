import { describe, expect, it, vi } from "vitest";

import { errors } from "../core/errors.js";
import { layout, resource, route } from "../core/routes.js";
import { scope } from "./request.js";
import { defaultPaths, sitemap, sitemapIndex } from "./sitemap.js";

const page = { server: async () => ({ default: () => null }) };

vi.mock(import("virtual:ebi/routes"), () => ({
	default: [],
	segmentDirectory: "",
	allowedActionOrigins: [],
	handleError: undefined,
}));

describe("defaultPaths", () => {
	it("lists only prerendered pages with no params, in route order, also inside layouts", () => {
		const table = [
			layout("root", page, [
				route("home", "/", { ...page, prerender: true }),
				route("account", "/account", page),
				route("post", "/blog/:slug", { ...page, prerender: true }),
				route("docs", "/docs/*", { ...page, prerender: true }),
				resource("feed", "/feed.xml", { server: async () => ({}), prerender: true }),
				layout("inner", page, [route("pricing", "/pricing", { ...page, prerender: true })]),
			]),
		];

		expect(defaultPaths(table)).toStrictEqual(["/", "/pricing"]);
	});
});

describe("sitemap", () => {
	async function body(options: Parameters<typeof sitemap>[0]): Promise<string> {
		return (await sitemap(options)()).text();
	}

	it.each([
		"ngrok.com",
		"/relative",
		"ftp://ngrok.com",
		"https://ngrok.com/blog",
		"https://ngrok.com?x=1",
	])("names EBI_SITEMAP_ORIGIN for the origin %s", async (origin) => {
		await expect(body({ origin })).rejects.toThrow(/EBI_SITEMAP_ORIGIN/u);
	});

	it("accepts an origin with a trailing slash and writes no double slash", async () => {
		await expect(
			body({ origin: "https://ngrok.com/", entries: () => [{ path: "/a" }] }),
		).resolves.toContain("<loc>https://ngrok.com/a</loc>");
	});

	it.each(["blog", "//evil.example/x", "", String.raw`/\catalog\march.xml`, String.raw`/a\b`])(
		"names EBI_SITEMAP_PATH for the path %j",
		async (path) => {
			await expect(
				body({ origin: "https://ngrok.com", entries: () => [{ path }] }),
			).rejects.toThrow(/EBI_SITEMAP_PATH/u);
		},
	);

	it.each([
		"yesterday",
		"2026-13-01",
		"12/05/2026",
		"2026-12-05T10:00",
		"2026-12-05T10:00Z",
		"2026-12",
		"2026-02-30",
		"2025-02-29",
		"2026-12-05T24:00:00Z",
		"2026-12-05T10:00:00+15:00",
		"0000-01-01",
		"0097-02-29",
		// Why: the ISO text of a `Date` outside the years 0000 to 9999 has a sign and six digits of year.
		new Date(Date.UTC(10_000, 0, 1)),
		new Date(Date.UTC(-100, 0, 1)),
	])("names EBI_SITEMAP_LASTMOD for %j", async (lastmod) => {
		await expect(
			body({ origin: "https://ngrok.com", entries: () => [{ path: "/a", lastmod }] }),
		).rejects.toThrow(/EBI_SITEMAP_LASTMOD/u);
	});

	it.each(["2024-02-29", "0096-02-29", "2026-12-05T10:00:00Z", "2026-12-05T10:00:00.5+01:00"])(
		"writes the valid lastmod %j as given",
		async (lastmod) => {
			await expect(
				body({ origin: "https://ngrok.com", entries: () => [{ path: "/a", lastmod }] }),
			).resolves.toContain(`<lastmod>${lastmod}</lastmod>`);
		},
	);

	it("percent-encodes a path, keeps its escapes and query, and lists two spellings once", async () => {
		const text = await body({
			origin: "https://ngrok.com",
			entries: () => [
				{ path: "/café au lait?a=1&b=2" },
				{ path: "/caf%C3%A9%20au%20lait?a=1&b=2" },
			],
		});

		expect(text.match(/<url>/gu)).toHaveLength(1);
		expect(text).toContain("<loc>https://ngrok.com/caf%C3%A9%20au%20lait?a=1&amp;b=2</loc>");
	});

	it.each(["/topic/part\u000B2", "/a\tb", "/a\nb", "/a\u0085b"])(
		"names EBI_SITEMAP_PATH for a control character in %j",
		async (path) => {
			await expect(
				body({ origin: "https://ngrok.com", entries: () => [{ path }] }),
			).rejects.toThrow(/EBI_SITEMAP_PATH/u);
		},
	);

	it("excludes a path in any spelling of its URL", async () => {
		const text = await body({
			origin: "https://ngrok.com",
			exclude: ["/café", "/~ana"],
			entries: () => [
				{ path: "/caf%C3%A9" },
				{ path: "/caf%c3%a9" },
				{ path: "/%7Eana" },
				{ path: "/%7eana" },
				{ path: "/a" },
			],
		});

		expect(text.match(/<loc>[^<]*<\/loc>/gu)).toStrictEqual(["<loc>https://ngrok.com/a</loc>"]);
	});

	it("lists each escape as the app spelled it, because the router matches a static path by its spelling", async () => {
		const text = await body({
			origin: "https://ngrok.com",
			entries: () => [{ path: "/%7eana/a%2fb" }, { path: "/~ana/a%2Fb" }],
		});

		expect(text.match(/<loc>[^<]*<\/loc>/gu)).toStrictEqual([
			"<loc>https://ngrok.com/%7eana/a%2fb</loc>",
			"<loc>https://ngrok.com/~ana/a%2Fb</loc>",
		]);
	});

	it("escapes a query or fragment character that RFC 3986 has no place for, and keeps the path and the origin", async () => {
		const text = await body({
			origin: "http://[::1]:3000",
			entries: () => [
				{ path: "/guide?tag[]=local&set={a|b}" },
				// Why the path stays: the router matches the static path `/series/[v2]` by its spelling.
				{ path: "/series/[v2]?tag[]=a" },
				{ path: "/a#b#c[d]" },
			],
		});

		expect(text.match(/<loc>[^<]*<\/loc>/gu)).toStrictEqual([
			"<loc>http://[::1]:3000/guide?tag%5B%5D=local&amp;set=%7Ba%7Cb%7D</loc>",
			"<loc>http://[::1]:3000/series/[v2]?tag%5B%5D=a</loc>",
			"<loc>http://[::1]:3000/a#b%23c%5Bd%5D</loc>",
		]);
	});

	it("takes a path of any length in exclude, because it is in no <loc>", async () => {
		await expect(
			body({
				origin: "https://ngrok.com",
				exclude: [`/${"a".repeat(2049)}`],
				entries: () => [{ path: "/ok" }],
			}),
		).resolves.toContain("<loc>https://ngrok.com/ok</loc>");
	});

	it("keeps a space at the end of a path, and escapes a % that starts no escape", async () => {
		const text = await body({
			origin: "https://ngrok.com",
			entries: () => [{ path: "/label " }, { path: "/50%-off" }, { path: "/100%" }],
		});

		expect(text.match(/<loc>[^<]*<\/loc>/gu)).toStrictEqual([
			"<loc>https://ngrok.com/label%20</loc>",
			"<loc>https://ngrok.com/50%25-off</loc>",
			"<loc>https://ngrok.com/100%25</loc>",
		]);
	});

	it("names EBI_SITEMAP_PATH for a URL of more than 2,048 characters, after it is encoded", async () => {
		const origin = "https://ngrok.com";
		// Each `é` is six characters in the URL.
		const fits = `/${"é".repeat(338)}${"a".repeat(2048 - origin.length - 1 - 338 * 6)}`;

		await expect(body({ origin, entries: () => [{ path: fits }] })).resolves.toContain("%C3%A9a");
		await expect(body({ origin, entries: () => [{ path: `${fits}a` }] })).rejects.toThrow(
			/EBI_SITEMAP_PATH.*2049 characters/u,
		);
	});

	it("writes the ISO text of a Date", async () => {
		await expect(
			body({
				origin: "https://ngrok.com",
				entries: () => [{ path: "/a", lastmod: new Date("2026-12-05T10:00:00Z") }],
			}),
		).resolves.toContain("<lastmod>2026-12-05T10:00:00.000Z</lastmod>");
	});

	it("names EBI_SITEMAP_LASTMOD for an invalid Date", async () => {
		await expect(
			body({
				origin: "https://ngrok.com",
				entries: () => [{ path: "/a", lastmod: new Date("x") }],
			}),
		).rejects.toThrow(/EBI_SITEMAP_LASTMOD/u);
	});

	it("allows 50,000 URLs and names sitemapIndex past them", async () => {
		const many = (count: number) => () =>
			Array.from({ length: count }, (_, index) => ({ path: `/p/${index}` }));

		await expect(body({ origin: "https://ngrok.com", entries: many(50_000) })).resolves.toContain(
			"/p/49999",
		);
		await expect(body({ origin: "https://ngrok.com", entries: many(50_001) })).rejects.toThrow(
			/EBI_SITEMAP_LIMIT/u,
		);
		expect(errors.EBI_SITEMAP_LIMIT.fix).toContain("sitemapIndex()");
	});

	it("stops the read of entries at the limit, so a later error does not replace it", async () => {
		let read = 0;
		function* entries(): Generator<{ path: string }> {
			for (;;) {
				read += 1;
				if (read > 50_001) {
					throw new Error("the list failed");
				}
				yield { path: `/p/${read}` };
			}
		}

		await expect(body({ origin: "https://ngrok.com", entries })).rejects.toThrow(
			/EBI_SITEMAP_LIMIT/u,
		);
		expect(read).toBe(50_001);
	});

	it("names EBI_SITEMAP_LIMIT for a file of more than 50 MiB with fewer than 50,000 URLs", async () => {
		const tail = "a".repeat(1740);
		const entries = () =>
			Array.from({ length: 30_000 }, (_, index) => ({ path: `/${index}/${tail}` }));

		await expect(body({ origin: "https://ngrok.com", entries })).rejects.toThrow(
			/EBI_SITEMAP_LIMIT.*\(more than 52,428,800 bytes\)/u,
		);
	});

	it("names EBI_SITEMAP_EMPTY for a sitemap with no URL", async () => {
		await expect(body({ origin: "https://ngrok.com" })).rejects.toThrow(/EBI_SITEMAP_EMPTY/u);
		await expect(
			body({ origin: "https://ngrok.com", exclude: ["/a"], entries: () => [{ path: "/a" }] }),
		).rejects.toThrow(/EBI_SITEMAP_EMPTY/u);
	});

	it("counts a repeated path once toward the limit", async () => {
		const entries = () =>
			Array.from({ length: 50_001 }, (_, index) => ({ path: `/p/${index % 10}` }));

		await expect(body({ origin: "https://ngrok.com", entries })).resolves.toContain("/p/9");
	});

	it("leaves an excluded entry out", async () => {
		const text = await body({
			origin: "https://ngrok.com",
			exclude: ["/"],
			entries: () => [{ path: "/" }, { path: "/a" }],
		});

		expect(text).toContain("<loc>https://ngrok.com/a</loc>");
		expect(text).not.toContain("<loc>https://ngrok.com/</loc>");
	});
});

describe("sitemap in a prerender", () => {
	it("leaves out each spelling of a page that the build recorded as noindex, and keeps the rest", async () => {
		const prerender = {
			dynamicReached: false,
			nonce: "",
			onDynamic: () => {},
			noindex: new Set(["/b"]),
		};
		const response = await scope.run(
			{ request: new Request("http://build.local/"), prerender },
			async () =>
				sitemap({
					origin: "https://ngrok.com",
					entries: () => [{ path: "/a" }, { path: "/b" }, { path: "/b/" }, { path: "/b#part" }],
				})(),
		);
		const text = await response.text();

		expect(text).toContain("<loc>https://ngrok.com/a</loc>");
		expect(text).not.toContain("https://ngrok.com/b");
	});
});

describe("sitemapIndex", () => {
	it("names EBI_SITEMAP_EMPTY for an index with no sitemap", () => {
		expect(() => sitemapIndex({ origin: "https://ngrok.com", sitemaps: [] })()).toThrow(
			/EBI_SITEMAP_EMPTY/u,
		);
	});

	it("names EBI_SITEMAP_LIMIT past 50,000 sitemaps, with the fix for an index", () => {
		const sitemaps = Array.from({ length: 50_001 }, (_, index) => `/sitemap-${index}.xml`);

		expect(() => sitemapIndex({ origin: "https://ngrok.com", sitemaps })()).toThrow(
			/EBI_SITEMAP_LIMIT/u,
		);
		expect(errors.EBI_SITEMAP_LIMIT.fix).toContain("`Sitemap:` line");
	});

	it("stops at the limit, so a later bad path does not replace EBI_SITEMAP_LIMIT", () => {
		const sitemaps = [
			...Array.from({ length: 50_001 }, (_, index) => `/sitemap-${index}.xml`),
			"no-leading-slash.xml",
		];

		expect(() => sitemapIndex({ origin: "https://ngrok.com", sitemaps })()).toThrow(
			/EBI_SITEMAP_LIMIT/u,
		);
	});

	it("lists each sitemap with the origin, escaped", async () => {
		const response = sitemapIndex({
			origin: "https://ngrok.com",
			sitemaps: ["/blog/sitemap.xml", "/docs/sitemap.xml?a=1&b=2"],
		})();

		await expect(response.text()).resolves.toBe(
			[
				'<?xml version="1.0" encoding="UTF-8"?>',
				'<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
				"<sitemap><loc>https://ngrok.com/blog/sitemap.xml</loc></sitemap>",
				"<sitemap><loc>https://ngrok.com/docs/sitemap.xml?a=1&amp;b=2</loc></sitemap>",
				"</sitemapindex>",
				"",
			].join("\n"),
		);
	});
});
