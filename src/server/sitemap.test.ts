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

	it.each(["blog", "//evil.example/x", ""])(
		"names EBI_SITEMAP_PATH for the path %j",
		async (path) => {
			await expect(
				body({ origin: "https://ngrok.com", entries: () => [{ path }] }),
			).rejects.toThrow(/EBI_SITEMAP_PATH/u);
		},
	);

	it.each(["yesterday", "2026-13-01", "12/05/2026", "2026-12-05T10:00"])(
		"names EBI_SITEMAP_LASTMOD for %j",
		async (lastmod) => {
			await expect(
				body({ origin: "https://ngrok.com", entries: () => [{ path: "/a", lastmod }] }),
			).rejects.toThrow(/EBI_SITEMAP_LASTMOD/u);
		},
	);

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
	it("leaves out each entry that the build recorded as noindex, and keeps the rest", async () => {
		const prerender = {
			dynamicReached: false,
			nonce: "",
			onDynamic: () => {},
			noindex: new Set(["/b"]),
		};
		const response = await scope.run(
			{ request: new Request("http://build.local/"), prerender },
			async () =>
				sitemap({ origin: "https://ngrok.com", entries: () => [{ path: "/a" }, { path: "/b" }] })(),
		);
		const text = await response.text();

		expect(text).toContain("<loc>https://ngrok.com/a</loc>");
		expect(text).not.toContain("<loc>https://ngrok.com/b</loc>");
	});
});

describe("sitemapIndex", () => {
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
