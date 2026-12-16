// End-to-end checks of the two fixture apps in a real browser: static pages, partial prerendering,
// forms with and without JavaScript, and the number of requests that each navigation makes.
// Run `pnpm run build`, then `pnpm run test:fixtures`. In CI, run `pnpm exec playwright install chromium` too; elsewhere,
// `EBI_CHROME` can name a Chrome binary.
import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo, Server, Socket } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { chromium } from "playwright";
import { createBuilder, createLogger, createServer as createViteServer, resolveConfig } from "vite";
import type { Browser, Page, Request } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ebi } from "../src/vite/index.ts";
import { buildFixture, fixturesDirectory, serveFixture } from "./harness.ts";
import type { Served } from "./harness.ts";

let browser: Browser;
const servers: Record<string, Served> = {};
/** A navigation payload's URL or path: a page's path with `/_ebi` at the end. */
const PAYLOAD = /\/_ebi(?:\?|$)/u;
/** The auth checks' login host. It takes each connection and never answers. */
let loginHost: Server;
const loginSockets: Socket[] = [];

beforeAll(async () => {
	// Why one at a time: the build prerenders in this process, and two React server renders that
	// share module state must not overlap.
	await buildFixture("site");
	await buildFixture("app");
	await buildFixture("site-app-server");
	await buildFixture("errors");
	await buildFixture("site-vercel");
	await buildFixture("mantle");
	await buildFixture("held");
	await buildFixture("mdx");
	await buildFixture("layouts");
	await buildFixture("app-client");
	const [site, app, onAppServer, errors, onVercel, mantle, held, mdx, layouts, appClient] =
		await Promise.all([
			serveFixture("site"),
			serveFixture("app"),
			serveFixture("site-app-server"),
			serveFixture("errors"),
			serveFixture("site-vercel"),
			serveFixture("mantle"),
			serveFixture("held"),
			serveFixture("mdx"),
			serveFixture("layouts"),
			serveFixture("app-client"),
		]);
	servers["app-client"] = appClient;
	servers.layouts = layouts;
	servers.held = held;
	servers.site = site;
	servers.errors = errors;
	servers.mantle = mantle;
	servers.mdx = mdx;
	servers["site-app-server"] = onAppServer;
	servers["site-vercel"] = onVercel;
	servers.app = app;
	loginHost = createServer((socket) => {
		loginSockets.push(socket);
	});
	await new Promise<void>((resolve) => {
		loginHost.listen(0, "127.0.0.1", resolve);
	});
	const { port } = loginHost.address() as AddressInfo;
	browser = await chromium.launch({
		...(process.env.EBI_CHROME == null ? {} : { executablePath: process.env.EBI_CHROME }),
		// Why: the old page then stays open while the login page loads, as on a slow network, so the
		// auth checks see each request that it still sends. A host that does not resolve ends it at once.
		args: [`--host-resolver-rules=MAP login.example.test 127.0.0.1:${port}`],
	});
});

afterAll(async () => {
	await browser.close();
	for (const server of Object.values(servers)) {
		server.close();
	}
	for (const socket of loginSockets) {
		socket.destroy();
	}
	loginHost.close();
});

type Fixture =
	| "site"
	| "app"
	| "site-app-server"
	| "errors"
	| "site-vercel"
	| "mantle"
	| "held"
	| "mdx"
	| "layouts"
	| "app-client";

function base(name: Fixture): string {
	const server = servers[name];
	if (server == null) {
		throw new Error(`the ${name} fixture is not served`);
	}
	return server.url;
}

/**
 * The `x-ebi-build` header of a fixture's tab: its build's segment directory, read from its server
 * build. Why: a payload request with no build loads the document, as one from another build does.
 */
function tabBuild(name: Fixture): Record<string, string> {
	const found: string[] = [];
	const walk = (directory: string): void => {
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			const file = join(directory, entry.name);
			if (entry.isDirectory()) {
				walk(file);
			} else if (file.endsWith(".js")) {
				found.push(...(readFileSync(file, "utf8").match(/\/assets\/ebi\/[\da-f]{16}\//gu) ?? []));
			}
		}
	};
	walk(join(fixturesDirectory, name, "build", "server"));
	return { "x-ebi-build": found[0] ?? "" };
}

/** A fresh page and a list of the paths that it requests from the fixture's origin. */
async function openPage(name: Fixture, path: string): Promise<{ page: Page; requests: string[] }> {
	const page = await browser.newPage();
	const requests: string[] = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.origin === base(name)) {
			requests.push(url.pathname + url.search);
		}
	});
	await page.goto(base(name) + path, { waitUntil: "networkidle" });
	return { page, requests };
}

/** Hovers a link as a person does, and waits until its prefetch settles. */
async function hover(page: Page, href: string): Promise<void> {
	const started: Promise<unknown>[] = [];
	const track = (request: Request): void => {
		started.push(request.response().then(async (response) => response?.finished()));
	};
	page.on("request", track);
	await page.hover(`a[href="${href}"]`);
	// Why a timer in the page: the router's 65 ms intent timer runs on the page's clock, and a busy CI runner slows that clock.
	await page.evaluate(async () => {
		await new Promise((resolve) => {
			setTimeout(resolve, 100);
		});
	});
	page.off("request", track);
	await Promise.all(started);
}

/** Clicks a link with no hover first, so the router has no prefetch to reuse. */
async function coldClick(page: Page, href: string): Promise<void> {
	await page.evaluate((target) => {
		document.querySelector<HTMLAnchorElement>(`a[href="${target}"]`)?.click();
	}, href);
}

/**
 * The prelude of each PPR shell of a build, from the build's manifest. Why a read of the file and not
 * an `import()`: Node keeps the first module that it loads from a path, and a test can build again.
 */
function readShells(build: string): Record<string, { prelude: string } | null> {
	const file = readFileSync(join(build, "server", "rsc", "__ebi_ppr.js"), "utf8");
	const text = /^export default JSON\.parse\((?<text>".*")\)\n$/su.exec(file)?.groups?.text;
	if (text == null) {
		throw new Error(`the manifest of ${build} is not \`export default JSON.parse("…")\``);
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build wrote this JSON.
	return JSON.parse(JSON.parse(text) as string) as Record<string, { prelude: string } | null>;
}

/** The files of the app fixture's `prefetch` chunks, from the route table of its build. */
function prefetchChunkFiles(): string[] {
	const assets = join(fixturesDirectory, "app", "build", "client", "assets");
	const read = (file: string): string => readFileSync(join(assets, file), "utf8");
	const table = readdirSync(assets).find(
		(file) => file.endsWith(".js") && read(file).includes("/endpoints/:endpointId"),
	);
	// The stubs import the chunks, in the table or in the preload list that Vite writes beside it.
	return [...new Set(read(table ?? "none.js").match(/routes-[\w-]+\.js/gu))];
}

/**
 * Waits until each `prefetch` stub of the app fixture has its chunk, so a click calls `prefetch`
 * with no `import()`. The router loads the chunks when the browser is idle after hydration. Why not
 * `networkidle`: `openPage` saw it, maybe before that load started.
 */
async function prefetchChunksLoaded(page: Page): Promise<void> {
	const files = prefetchChunkFiles();
	// A chunk has an entry only after its stub asked for it.
	await page.waitForFunction((names) => {
		const loaded = performance.getEntriesByType("resource").map((entry) => entry.name);
		return names.every((name) => loaded.some((url) => url.endsWith(`/${name}`)));
	}, files);
	// Why an `import()` of each: the stub's own started first, so it has its chunk when these end.
	// Why a string: Vitest changes an `import()` in this file, and the browser must run it as is.
	await page.evaluate(
		`Promise.all(${JSON.stringify(files.map((file) => `/assets/${file}`))}.map((file) => import(file))).then(() => null)`,
	);
}

/** The requests that `action` makes. */
async function requestsDuring(requests: string[], action: () => Promise<void>): Promise<string[]> {
	const start = requests.length;
	await action();
	return requests.slice(start);
}

/**
 * Opens a page of the held fixture with the named islands held, so their Suspense boundaries
 * stay dehydrated until `open` releases them. `errors` collects the page's uncaught errors, such as
 * React's hydration mismatch.
 */
async function openHeld(
	path: string,
	gates: string[],
): Promise<{
	page: Page;
	requests: string[];
	errors: string[];
	open: (name: string) => Promise<void>;
}> {
	const page = await browser.newPage();
	const requests: string[] = [];
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.origin === base("held")) {
			requests.push(url.pathname + url.search);
		}
	});
	await page.addInitScript((names) => {
		const held: Record<string, Promise<void>> = {};
		const release: Record<string, () => void> = {};
		for (const name of names) {
			held[name] = new Promise((resolve) => {
				release[name] = resolve;
			});
		}
		Object.assign(globalThis, { ebiGates: held, ebiRelease: release });
	}, gates);
	await page.goto(base("held") + path, { waitUntil: "networkidle" });
	const open = async (name: string): Promise<void> => {
		await page.evaluate((gate) => {
			(Reflect.get(Reflect.get(globalThis, "ebiRelease") as object, gate) as () => void)();
		}, name);
	};
	return { page, requests, errors, open };
}

/** Saves an element in the page, so `isSameNode` can tell whether React replaced it. */
async function keepNode(page: Page, selector: string): Promise<void> {
	await page.evaluate((target) => {
		Reflect.set(globalThis, `ebiKept ${target}`, document.querySelector(target));
	}, selector);
}

async function isSameNode(page: Page, selector: string): Promise<boolean> {
	return page.evaluate(
		(target) => Reflect.get(globalThis, `ebiKept ${target}`) === document.querySelector(target),
		selector,
	);
}

describe("package", () => {
	it("ships no runtime import of react-router, an optional peer for types only", () => {
		const dist = new URL("../dist/", import.meta.url);
		const files = readdirSync(dist, { recursive: true, encoding: "utf8" }).filter((file) =>
			file.endsWith(".js"),
		);
		const importing = files.filter((file) =>
			/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']react-router["']/u.test(
				readFileSync(new URL(file, dist), "utf8"),
			),
		);

		expect(files.length).toBeGreaterThan(0);
		expect(importing).toStrictEqual([]);
	});
});

describe("site", () => {
	it("loads no TanStack Query, because no route declares `prefetch`", () => {
		const assets = join(fixturesDirectory, "site", "build", "client", "assets");
		const code = readdirSync(assets)
			.filter((file) => file.endsWith(".js"))
			.map((file) => readFileSync(join(assets, file), "utf8"))
			.join("\n");

		// The stub in place of Query carries the code, and query-core is gone: this string is in it.
		expect(code).toContain("EBI_QUERY_OFF");
		expect(code).not.toContain("Missing queryFn");
	});

	it("no client chunk holds the build's id, so a chunk keeps its name when its code is the same", () => {
		const assets = join(fixturesDirectory, "site", "build", "client", "assets");
		const [id = "none"] = readdirSync(join(assets, "ebi"));
		const holders = readdirSync(assets).filter(
			(file) => file.endsWith(".js") && readFileSync(join(assets, file), "utf8").includes(id),
		);

		expect({ id, holders }).toStrictEqual({
			id: expect.stringMatching(/^[\da-f]{16}$/u),
			holders: [],
		});
	});

	it("a static page comes from the client build", async () => {
		const response = await fetch(`${base("site")}/`);

		expect(response.headers.get("x-static")).toBe("1");
		await expect(response.text()).resolves.toMatch(/<h1>Home<\/h1>/u);
	});

	it("a link to a page with a non-ASCII path opens it with no document load", async () => {
		const { page, requests } = await openPage("site", "/caf%C3%A9");
		requests.length = 0;
		await page.click("#dish-link");
		await page.waitForSelector("h1:text('Dish té')");

		expect(new URL(page.url()).pathname).toBe("/caf%C3%A9/t%C3%A9");
		// Why: a path that the client does not match loads a document.
		expect(requests).not.toContain("/caf%C3%A9/t%C3%A9");

		await page.close();
	});

	it("a prerender reads the values in the app's .env files", async () => {
		const response = await fetch(`${base("site")}/thanks`);

		expect(response.headers.get("x-static")).toBe("1");
		await expect(response.text()).resolves.toContain('<p id="site-name">Fixture Site</p>');
	});

	it("the build names each route whose prerender read a .env value, and not a real one", async () => {
		const root = join(fixturesDirectory, ".prerender-env");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "site"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const dotenv = join(root, ".env.production");
		const keys = ["MODULE", "COMPONENT", "META", "RESOURCE"].map((key) => `EBI_FIXTURE_${key}=x`);
		writeFileSync(
			dotenv,
			["EBI_FIXTURE_SITE_NAME=Copy One", "EBI_FIXTURE_REAL=from the file", ...keys, ""].join("\n"),
		);
		const edit = (file: string, from: string, to: string): void => {
			const at = join(root, "app", file);
			writeFileSync(at, readFileSync(at, "utf8").replace(from, to));
		};
		edit(
			"thanks.tsx",
			"siteName: process.env.EBI_FIXTURE_SITE_NAME",
			"siteName: process.env.EBI_FIXTURE_SITE_NAME ?? process.env.EBI_FIXTURE_REAL",
		);
		// A read in a module, a component, and `meta` count for the page; a resource's for itself.
		edit(
			"about.tsx",
			"export function meta",
			"const mod = process.env.EBI_FIXTURE_MODULE;\nexport function meta",
		);
		edit(
			"about.tsx",
			'{ title: "About" }',
			'{ title: mod == null ? "About" : process.env.EBI_FIXTURE_META }',
		);
		edit(
			"about.tsx",
			"<h1>About</h1>",
			'<h1 data-x={"EBI_FIXTURE_COMPONENT" in process.env}>About</h1>',
		);
		edit(
			"feed.ts",
			"<title>Fixture</title>",
			`<title>\${process.env.EBI_FIXTURE_RESOURCE}</title>`,
		);
		edit("feed.ts", '"<rss>', "`<rss>");
		edit("feed.ts", '</rss>",', "</rss>`,");
		const warnings: string[] = [];
		const logger = createLogger("warn");
		logger.warn = (message) => {
			warnings.push(message);
		};
		const build = async (): Promise<void> =>
			(await createBuilder({ root, customLogger: logger })).buildApp();
		const thanksHtml = (): string =>
			readFileSync(join(root, "build", "client", "thanks", "index.html"), "utf8");
		// A value that the real environment sets is the deployment's, not the build machine's file.
		process.env.EBI_FIXTURE_REAL = "from the environment";
		let first = "";
		let second = "";
		try {
			await build();
			first = thanksHtml();
			// A second build in the same process reads the edited file, as after a dev server restart.
			writeFileSync(dotenv, readFileSync(dotenv, "utf8").replace("Copy One", "Copy Two"));
			warnings.length = 0;
			await build();
			second = thanksHtml();
		} finally {
			delete process.env.EBI_FIXTURE_REAL;
			rmSync(root, { recursive: true, force: true });
		}
		const notices = warnings
			.map(
				(message) =>
					/^\[ebi\] route `(?<route>[^`]+)`: its prerender read (?<keys>.*) from a \.env file/u.exec(
						message,
					)?.groups,
			)
			.filter((groups) => groups != null)
			.map((groups) => `${groups.route}: ${groups.keys}`);

		expect(notices.toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
			"about: `EBI_FIXTURE_COMPONENT`, `EBI_FIXTURE_META`, `EBI_FIXTURE_MODULE`",
			"feed: `EBI_FIXTURE_RESOURCE`",
			"thanks: `EBI_FIXTURE_SITE_NAME`",
		]);
		expect(warnings.find((message) => message.includes("route `thanks`"))).toContain(
			"import.meta.env",
		);
		expect([first.includes("Copy One"), second.includes("Copy Two")]).toStrictEqual([true, true]);
	}, 120_000);

	it("a prerendered resource is a file in the client build", async () => {
		const response = await fetch(`${base("site")}/feed.xml`);

		expect(response.headers.get("x-static")).toBe("1");
		await expect(response.text()).resolves.toBe(
			"<rss><channel><title>Fixture</title></channel></rss>",
		);
	});

	it("sitemap() lists the prerendered pages with no params, less exclude and noindex pages, then its entries", async () => {
		const response = await fetch(`${base("site")}/sitemap.xml`);

		expect(response.headers.get("x-static")).toBe("1");
		expect(response.headers.get("content-type")).toMatch(/^application\/xml/u);
		await expect(response.text()).resolves.toBe(
			[
				'<?xml version="1.0" encoding="UTF-8"?>',
				'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
				"<url><loc>https://example.com/</loc></url>",
				"<url><loc>https://example.com/about</loc></url>",
				"<url><loc>https://example.com/pricing</loc></url>",
				"<url><loc>https://example.com/gallery</loc></url>",
				"<url><loc>https://example.com/ppr-visitor</loc></url>",
				"<url><loc>https://example.com/ppr-strict</loc></url>",
				"<url><loc>https://example.com/preview</loc></url>",
				"<url><loc>https://example.com/clash</loc></url>",
				"<url><loc>https://example.com/search</loc></url>",
				"<url><loc>https://example.com/thanks</loc></url>",
				"<url><loc>https://example.com/caf%C3%A9</loc></url>",
				"<url><loc>https://example.com/items/1</loc><lastmod>2026-12-05</lastmod></url>",
				"<url><loc>https://example.com/items/a&amp;b</loc><lastmod>2026-12-01T00:00:00.000Z</lastmod></url>",
				"</urlset>",
				"",
			].join("\n"),
		);
	});

	it("a build with no sitemap never calls a PPR page's headers", () => {
		// Why `app`: it has a PPR page with `headers` and no `sitemap()`.
		const mark = join(fixturesDirectory, "app/build/server/rsc/assets/ppr-headers-at-build");

		expect(existsSync(mark)).toBe(false);
	});

	it("a page's file wins over a prerendered resource at the same file", async () => {
		const response = await fetch(`${base("site")}/clash`);

		await expect(response.text()).resolves.toContain("<h1>Clash page</h1>");
	});

	it("a resource answers GET and HEAD from its loader, as is", async () => {
		const url = `${base("site")}/echo/ada`;
		const get = await fetch(url);
		const head = await fetch(url, { method: "HEAD" });

		expect([get.status, get.headers.get("x-echo")]).toStrictEqual([203, "loader"]);
		await expect(get.json()).resolves.toStrictEqual({ name: "ada" });
		expect([head.status, head.headers.get("x-echo")]).toStrictEqual([203, "loader"]);
		await expect(head.text()).resolves.toBe("");
	});

	it("a resource answers each other method from its action, with the raw body", async () => {
		const url = `${base("site")}/echo/ada`;
		const post = await fetch(url, {
			method: "POST",
			body: JSON.stringify({ a: 1 }),
			headers: { "content-type": "application/json" },
		});
		const put = await fetch(url, { method: "PUT", body: "raw" });
		const thrown = await fetch(url, { method: "DELETE" });

		await expect(post.json()).resolves.toStrictEqual({ method: "POST", body: '{"a":1}' });
		await expect(put.json()).resolves.toStrictEqual({ method: "PUT", body: "raw" });
		expect([thrown.status, thrown.headers.get("x-echo")]).toStrictEqual([409, "thrown"]);
	});

	it("a page action gets a JSON or binary body untouched, and a form post's fields", async () => {
		const at = base("site");
		const post = async (body: BodyInit, type: string): Promise<string> => {
			const response = await fetch(`${at}/body`, {
				method: "POST",
				headers: { origin: at, "content-type": type },
				body,
			});
			return `${response.status} ${/id="body">(?<body>[^<]*)</u.exec(await response.text())?.groups?.body}`;
		};

		expect({
			json: await post('{"a":1}\n', "application/json"),
			proto: await post(new Uint8Array([10, 0, 255]), "application/proto"),
			form: await post("note=hi", "application/x-www-form-urlencoded"),
		}).toStrictEqual({
			json: "200 keys= bytes=123,34,97,34,58,49,125,10",
			proto: "200 keys= bytes=10,0,255",
			form: "200 keys=note bytes=110,111,116,101,61,104,105",
		});
	});

	it("a resource refuses a POST whose Origin is another site, before its action runs", async () => {
		const response = await fetch(`${base("site")}/echo/ada`, {
			method: "POST",
			headers: { origin: "https://evil.example" },
			body: new URLSearchParams({ a: "1" }),
		});

		expect(response.status).toBe(403);
		await expect(response.text()).resolves.toContain("EBI_ACTION_ORIGIN");
	});

	it("a resource runs a POST with no Origin, as a webhook sends it", async () => {
		const response = await fetch(`${base("site")}/echo/ada`, { method: "POST", body: "event" });

		await expect(response.json()).resolves.toStrictEqual({ method: "POST", body: "event" });
	});

	it("a resource runs a POST from an origin in allowedActionOrigins", async () => {
		const response = await fetch(`${base("site")}/echo/ada`, {
			method: "POST",
			headers: { origin: "https://partner.example" },
			body: "event",
		});

		await expect(response.json()).resolves.toStrictEqual({ method: "POST", body: "event" });
	});

	it("a link to a resource loads a document, and a hover does not prefetch it", async () => {
		const { page, requests } = await openPage("site", "/");
		await page.evaluate(() => Reflect.set(globalThis, "ebiKept", true));
		const during = await requestsDuring(requests, async () => {
			await hover(page, "/echo/ada");
		});

		expect(during).toStrictEqual([]);

		await page.click('a[href="/echo/ada"]');
		await page.waitForURL("**/echo/ada");

		expect(requests.some((path) => PAYLOAD.test(path))).toBe(false);
		await expect(page.evaluate(() => Reflect.get(globalThis, "ebiKept") === true)).resolves.toBe(
			false,
		);

		await page.close();
	});

	it("a partial prerender sends the shell, then fills the hole for the request", async () => {
		const response = await fetch(`${base("site")}/pricing`, { headers: { "x-region": "eu" } });

		expect(response.headers.get("x-ebi")).toBe("ppr");

		const html = await response.text();
		const hole = html.search(/Prices for (?:<!-- -->)?eu/u);

		// The shell comes first, with the fallback, then the hole.
		expect(hole).toBeGreaterThan(html.indexOf("<h1>Pricing</h1>"));
		expect(html).toContain("Loading prices");
	});

	it.each([
		{
			tag: "another tag in the page than the shell's, such as an `itemProp` tag",
			path: "/pricing?scope",
			pattern: /<meta itemProp="name"[^>]*>/gu,
			tags: ['<meta itemProp="name" content="Pricing"/>'],
		},
		{
			tag: "other JSON-LD than the shell's, in a property that `JSON.stringify` does not show",
			path: "/items/7?offer=sale",
			pattern: /<script type="application\/ld\+json">[^<]*/gu,
			tags: ['<script type="application/ld+json">{"offer":"sale"}'],
		},
		// Why a new render: the browser gets the object from the Flight data, which can give it another
		// text than the server's object has.
		{
			tag: "a tag whose value is an object, here one that holds itself",
			path: "/pricing?loop",
			pattern: /<meta name="rank"[^>]*>/gu,
			tags: ['<meta name="rank" content="[object Object]"/>'],
		},
	])("a request with $tag gets a new render, not the shell", async ({ path, pattern, tags }) => {
		const response = await fetch(`${base("site")}${path}`, { headers: { "x-region": "eu" } });
		const html = await response.text();

		expect(response.status).toBe(200);
		expect(response.headers.get("x-ebi")).toBeNull();
		// Why the HTML and each copy of the tag: a crawler reads the HTML, and the shell holds the
		// build's tag in its place.
		expect(html.match(pattern)).toStrictEqual(tags);
		// The page's hole renders for the request too.
		expect(html).toMatch(/Prices for (?:<!-- -->)?eu|Item (?:<!-- -->)?7/u);
	});

	it.each([
		{
			tag: "another tag of a layout than the build's",
			path: "/pricing?preview",
			pattern: /<meta name="robots"[^>]*>/gu,
			tags: ['<meta name="robots" content="noindex"/>'],
		},
		{
			tag: "another tag of the page than the build's",
			path: "/pricing?plan=pro",
			pattern: /<meta name="plan"[^>]*>/gu,
			tags: ['<meta name="plan" content="pro"/>'],
		},
		{
			tag: "a tag whose value JSON does not hold",
			path: "/pricing?big",
			pattern: /<meta name="rank"[^>]*>/gu,
			tags: ['<meta name="rank" content="2"/>'],
		},
	])(
		"a request with $tag keeps the shell, with its own tag in the head",
		async ({ path, pattern, tags }) => {
			const response = await fetch(`${base("site")}${path}`, { headers: { "x-region": "eu" } });
			const html = await response.text();

			expect(response.headers.get("x-ebi")).toBe("ppr");
			// Why the head: a crawler and a visitor with no JavaScript read the tags of the HTML.
			expect(html.split("</head>")[0]?.match(pattern)).toStrictEqual(tags);
			// The document has no other copy, such as the tag of the build.
			expect(html.match(pattern)).toStrictEqual(tags);
		},
	);

	it("a prerendered route with a param puts the param and the pathname in its tags", async () => {
		const heads = await Promise.all(
			["/items/7", "/items/8"].map(async (path) => {
				const response = await fetch(`${base("site")}${path}`);
				const head = (await response.text()).split("</head>")[0] ?? "";
				return {
					shell: response.headers.get("x-ebi"),
					titles: head.match(/<title>[^<]*<\/title>/gu),
					canonical: head.match(/<link rel="canonical"[^>]*>/gu),
				};
			}),
		);

		// Why two URLs: one shell serves each URL of the route, and each request writes its own tags.
		expect(heads).toStrictEqual([
			{
				shell: "ppr",
				titles: ["<title>7 of the items</title>"],
				canonical: ['<link rel="canonical" href="/items/7"/>'],
			},
			{
				shell: "ppr",
				titles: ["<title>8 of the items</title>"],
				canonical: ['<link rel="canonical" href="/items/8"/>'],
			},
		]);
	});

	it("a shell with the request's tags hydrates with one copy of each tag", async () => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("console", (message) => {
			if (message.type() === "error") {
				errors.push(message.text());
			}
		});
		page.on("pageerror", (error) => {
			errors.push(String(error));
		});
		await page.goto(`${base("site")}/items/7`, { waitUntil: "networkidle" });
		const tagsOf = async (): Promise<string[]> =>
			page.evaluate(() =>
				[...document.querySelectorAll('title, link[rel="canonical"]')].map(
					(node) => node.outerHTML,
				),
			);
		const first = await tagsOf();
		await page.click('a[href="/items/1"]');
		await page.waitForFunction(() => document.querySelector("#item")?.textContent === "Item 1");

		expect(errors).toStrictEqual([]);
		expect(first).toStrictEqual([
			"<title>7 of the items</title>",
			'<link rel="canonical" href="/items/7">',
		]);
		// A navigation replaces the tags of the page.
		await expect(tagsOf()).resolves.toStrictEqual([
			"<title>1 of the items</title>",
			'<link rel="canonical" href="/items/1">',
		]);

		await page.close();
	});

	it("a request with the tags of the shell resumes the shell", async () => {
		const response = await fetch(`${base("site")}/pricing?plan=all`);
		const html = await response.text();

		expect(response.headers.get("x-ebi")).toBe("ppr");
		expect(html).toContain('<meta name="plan" content="all"/>');
	});

	it("a document with no PPR shell streams its shell before a slow boundary, and a bot gets the whole page", async () => {
		/** The first chunk of `/pricing` with no PPR shell and a hole that takes 1 s. */
		async function firstChunk(userAgent: string): Promise<string> {
			const response = await fetch(`${base("site")}/pricing?__noppr`, {
				headers: { "user-agent": userAgent, "x-hole-delay": "1000" },
			});
			const reader = response.body?.getReader();
			const chunk = await reader?.read();
			await reader?.cancel();
			return new TextDecoder().decode(chunk?.value);
		}
		const visitor = await firstChunk(
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
		);
		const bot = await (
			await fetch(`${base("site")}/pricing?__noppr`, {
				headers: {
					"user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
					"x-hole-delay": "1000",
				},
			})
		).text();

		expect(visitor).toContain("<h1>Pricing</h1>");
		expect(visitor).not.toMatch(/Prices for/u);
		// The bot's page holds the hole in place, with no fallback for a script to replace.
		expect(bot).toMatch(/Prices for/u);
		expect(bot).not.toContain('<p id="region">Loading prices');
	});

	it("a page with no shell and the id `constructor` renders for the request", async () => {
		const response = await fetch(`${base("site")}/named`);

		// Why: the server found `Object.prototype.constructor` as the shell of the page, and failed.
		expect(response.status).toBe(200);
		expect(response.headers.get("x-ebi")).not.toBe("ppr");
		await expect(response.text()).resolves.toContain('<h1 id="named">Named</h1>');
	});

	it("a partial prerender of a route with a param resumes its shell for each URL", async () => {
		const response = await fetch(`${base("site")}/items/7`);

		expect(response.headers.get("x-ebi")).toBe("ppr");

		const html = await response.text();
		const fallback = html.indexOf("Loading item");
		const hole = html.search(/Item (?:<!-- -->)?7/u);
		const shells = readShells(join(fixturesDirectory, "site", "build"));

		// Why the shell of the build: a request can render the fallback too, and then the request uses
		// no key of the build.
		expect(shells.item?.prelude).toContain('<p id="item">Loading item</p>');
		// The shell comes first, with the fallback, then the server sends the hole. `$RX` is React's
		// script for a boundary that the browser must render.
		expect({ fallback: fallback !== -1, holeAfterFallback: hole > fallback }).toStrictEqual({
			fallback: true,
			holeAfterFallback: true,
		});
		expect(html).not.toContain("$RX");
	});

	it("a resumed shell of a route with a param hydrates with no error", async () => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`${base("site")}/items/7`);
		// Why the fiber key: React sets it on a node when it hydrates the node, and React reports the
		// error of a boundary before the content of that boundary is on screen.
		await page.waitForFunction(() => {
			const item = document.querySelector("#item");
			return (
				item?.textContent === "Item 7" &&
				Object.keys(item).some((key) => key.startsWith("__reactFiber"))
			);
		});

		expect(errors).toStrictEqual([]);

		await page.close();
	});

	it("a navigation to another param of one route mounts the page again, with no form of the page before", async () => {
		const { page, requests } = await openPage("site", "/items/1");
		// Why: the fallback of item 1 must be gone before the check waits for the fallback of the new item.
		await page.waitForSelector("#save:text('Save item 1')");
		await page.fill("#note", "typed");
		try {
			const during = await requestsDuring(requests, async () => {
				await coldClick(page, "/items/held");
				await page.waitForURL("**/items/held");
				// The detail of the new page waits, so the page shows its fallback.
				await page.waitForSelector("#item:text('Loading item')");
			});

			// Why: a form of item 1 that stays on screen at the URL of the new item posts to the new item.
			await expect(page.locator("#save").count()).resolves.toBe(0);
			await expect(page.inputValue("#note")).resolves.toBe("");
			expect(during).toStrictEqual(["/items/held/_ebi?_ebi_key=item%40%2Fitems%2Fheld"]);
		} finally {
			// Why here: a check that fails must not leave the request of the page open for the next checks.
			await fetch(`${base("site")}/items-release`);
		}

		await expect(page.locator("#save").textContent()).resolves.toBe("Save item held");

		await page.close();
	});

	it("a document request renders its server components one time", async () => {
		async function renders(): Promise<number> {
			const html = await (await fetch(`${base("site")}/renders`)).text();
			return Number(/<p id="renders">(?<count>\d+)<\/p>/u.exec(html)?.groups?.count);
		}
		const first = await renders();

		await expect(renders()).resolves.toBe(first + 1);
	});

	it("a form works with no JavaScript", async () => {
		const invalid = await fetch(`${base("site")}/contact`, {
			method: "POST",
			headers: { origin: base("site") },
			body: new URLSearchParams({ email: "nobody" }),
		});

		expect(invalid.status).toBe(200);
		await expect(invalid.text()).resolves.toMatch(/Enter an email address/u);

		const valid = await fetch(`${base("site")}/contact`, {
			method: "POST",
			headers: { origin: base("site") },
			body: new URLSearchParams({ email: "a@example.com" }),
			redirect: "manual",
		});

		expect(valid.status).toBe(303);
		expect(valid.headers.get("location")).toBe("/thanks");
	});

	it("a prefetched navigation makes no request", async () => {
		const { page, requests } = await openPage("site", "/");
		await hover(page, "/about");
		const during = await requestsDuring(requests, async () => {
			await page.click('a[href="/about"]');
			await page.waitForSelector("h1:text('About')");
		});

		expect(during).toStrictEqual([]);
		expect(new URL(page.url()).pathname).toBe("/about");

		await page.close();
	});

	it("the head has one title, of the deepest route, after each client navigation and back", async () => {
		const { page, requests } = await openPage("site", "/about");
		const head = async (): Promise<{ titles: string[]; descriptions: number }> =>
			page.evaluate(() => ({
				titles: [...document.head.querySelectorAll("title")].map((title) => title.textContent),
				descriptions: document.head.querySelectorAll('meta[name="description"]').length,
			}));

		await expect(head()).resolves.toStrictEqual({ titles: ["About"], descriptions: 1 });

		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/pricing");
			await page.waitForSelector("h1:text('Pricing')");
		});

		// Why: a client navigation fetches a payload, and a document load would fetch the page.
		expect(during.filter((path) => path === "/pricing")).toStrictEqual([]);
		await expect(head()).resolves.toStrictEqual({ titles: ["ebi site fixture"], descriptions: 1 });

		await page.goBack();
		await page.waitForSelector("h1:text('About')");

		await expect(head()).resolves.toStrictEqual({ titles: ["About"], descriptions: 1 });
		await expect(page.title()).resolves.toBe("About");

		await page.close();
	});

	it("a prefetched click shows a page whose stylesheet follows its canonical link", async () => {
		const { page } = await openPage("site", "/");
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await hover(page, "/about");
		await page.click('a[href="/about"]');
		await page.waitForSelector("h1:text('About')");

		expect(errors).toStrictEqual([]);
		await expect(
			page.evaluate(() => document.head.querySelectorAll('link[rel="canonical"]').length),
		).resolves.toBe(1);

		await page.close();
	});

	it("a 404 page has only the error page's head tags", async () => {
		const response = await fetch(`${base("site")}/no-such-page`);
		// Why the head only: the Flight payload in the body still names the layout's tags.
		const head = (await response.text()).split("</head>")[0] ?? "";

		expect(response.status).toBe(404);
		expect(head.match(/<title>[^<]*<\/title>/gu)).toStrictEqual(["<title>404 Not Found</title>"]);
		expect(head).not.toContain('name="description"');
		expect(head.match(/<meta name="robots"[^>]*>/gu)).toHaveLength(1);
	});

	it("a component that compares the location during render sees one change for each navigation", async () => {
		const { page } = await openPage("site", "/");
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.click('a[href="/about"]');
		await page.waitForSelector("h1:text('About')");
		await page.click('a[href="/"]');
		await page.waitForSelector("h1:text('Home')");

		await expect(page.textContent("#navigations")).resolves.toBe("2");
		expect(errors).toStrictEqual([]);

		await page.close();
	});

	it("a cold navigation to a partial prerender fetches its shell and its hole", async () => {
		const { page, requests } = await openPage("site", "/");
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/pricing");
			await page.waitForSelector("#region:text('Prices for')");
		});

		expect(during.toSorted()).toStrictEqual([
			expect.stringMatching(/^\/assets\/ebi\/[\da-f]{16}\/pricing~40~2Fpricing\.rsc$/u),
			"/pricing/_ebi?_ebi_key=pricing%40%2Fpricing",
		]);

		await page.close();
	});

	it("back to a partial prerender that the visitor left before its hole came fills the hole", async () => {
		const { page } = await openPage("site", "/");
		await page.evaluate(() => {
			document.body.insertAdjacentHTML("beforeend", '<a href="/contact">Contact</a>');
		});
		// Why the delay: the visitor must leave the page before its hole comes.
		await page.route("**/pricing/_ebi?*", async (route) => {
			await page.waitForTimeout(300);
			await route.continue();
		});
		await coldClick(page, "/pricing");
		await page.waitForSelector("h1:text('Pricing')");
		await coldClick(page, "/contact");
		await page.waitForSelector("#subscribed");
		// Why the wait: the hole comes while the visitor is away, so the page drops it.
		await page.waitForTimeout(600);
		await page.unroute("**/pricing/_ebi?*");
		await page.goBack();

		await expect(
			page.waitForSelector("#region:text('Prices for')", { timeout: 5000 }),
		).resolves.not.toBeNull();

		await page.close();
	});

	it("back and forward over a fragment link make no request", async () => {
		const { page, requests } = await openPage("site", "/");
		await page.evaluate(() => {
			document.body.insertAdjacentHTML("beforeend", '<a href="#end" id="end">End</a>');
		});
		const during = await requestsDuring(requests, async () => {
			await page.click("#end");
			await page.waitForFunction(() => location.hash === "#end");
			await page.goBack();
			await page.waitForFunction(() => location.hash === "");
			await page.goForward();
			await page.waitForFunction(() => location.hash === "#end");
			await page.waitForLoadState("networkidle");
		});

		expect(during).toStrictEqual([]);

		await page.close();
	});

	it("navigates on the client to a path that holds a comma", async () => {
		const { page, requests } = await openPage("site", "/");
		await page.evaluate(() => {
			const anchor = document.createElement("a");
			anchor.href = "/tags/a,b";
			anchor.textContent = "Tag";
			document.body.prepend(anchor);
		});
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/tags/a,b");
			await page.waitForSelector("h1:text('Tag a,b')");
		});

		// One payload for the page's own segment, and no document load.
		expect(during).toStrictEqual(["/tags/a,b/_ebi?_ebi_key=tag%40%2Ftags%2Fa%2Cb"]);

		await page.close();
	});

	it("a link opens the next page at the top, and back and forward restore the offset of each page", async () => {
		const { page } = await openPage("site", "/pricing");
		await page.evaluate(() => {
			globalThis.scrollTo(0, 1000);
		});
		await coldClick(page, "/about");
		await page.waitForSelector("h1:text('About')");

		await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(0);

		await page.evaluate(() => {
			globalThis.scrollTo(0, 700);
		});
		await page.goBack();
		await page.waitForSelector("h1:text('Pricing')");

		await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(1000);

		await page.goForward();
		await page.waitForSelector("h1:text('About')");

		await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(700);

		await page.close();
	});

	it("a navigation payload holds only the segments that the client asks for", async () => {
		const payload = async (path: string): Promise<string> =>
			(await fetch(`${base("site")}${path}`, { headers: tabBuild("site") })).text();
		// The root layout's nav holds "Pricing"; the client has that segment already.
		const comma = await payload("/tags/a,b/_ebi?_ebi_key=tag%40%2Ftags%2Fa%2Cb");
		// Two of the three segments of `/docs`: the root layout and the page, with no docs layout.
		const text = await (
			await fetch(`${base("errors")}/docs/_ebi?_ebi_key=root&_ebi_key=index%40%2Fdocs`, {
				headers: tabBuild("errors"),
			})
		).text();

		expect({
			comma: comma.includes("Tag") && !comma.includes("Pricing"),
			two: text.includes("Shaky") && text.includes("index@/docs") && !text.includes("docs layout"),
		}).toStrictEqual({ comma: true, two: true });
	});

	it("an answer with no segment is JSON text for a request that accepts it, and each other answer is Flight", async () => {
		const accept = "application/vnd.ebi+json, text/x-component";
		const post = async (
			fields: Record<string, string>,
			headers: Record<string, string> = {},
		): Promise<Response> =>
			fetch(`${base("site")}/tally`, {
				method: "POST",
				headers: {
					origin: base("site"),
					"x-ebi": "action",
					accept,
					...tabBuild("site"),
					...headers,
				},
				body: new URLSearchParams(fields),
				redirect: "manual",
			});
		const redirect = await post({ next: "1" });
		const fetcher = await post({}, { "x-ebi-fetcher": "1" });
		const form = await post({});
		// A tab that loaded before a deploy: its requests name no payload type, and it reads only Flight.
		const oldRedirect = await post({ next: "1" }, { accept: "*/*" });
		const oldFetcher = await post({}, { "x-ebi-fetcher": "1", accept: "*/*" });
		const type = (response: Response): string | undefined =>
			response.headers.get("content-type")?.split(";")[0];

		expect(
			[redirect, fetcher, form, oldRedirect, oldFetcher].map((response) => type(response)),
		).toStrictEqual([
			"application/vnd.ebi+json",
			"application/vnd.ebi+json",
			"text/x-component",
			"text/x-component",
			"text/x-component",
		]);
		await expect(redirect.json()).resolves.toStrictEqual({ segments: [], redirect: "/tally?next" });
		await expect(fetcher.json()).resolves.toStrictEqual({
			segments: [],
			actionData: { added: expect.any(Number) as number },
			revalidate: true,
		});

		await Promise.all([form, oldRedirect, oldFetcher].map(async (old) => old.body?.cancel()));
	});

	it("the router's navigation, form submit, and fetcher submit each ask for the JSON payload type", async () => {
		const { page } = await openPage("site", "/tally");
		const asked: string[] = [];
		const answered: string[] = [];
		page.on("response", (response) => {
			const request = response.request();
			const { pathname } = new URL(request.url());
			if (request.method() === "POST" || pathname.endsWith("/_ebi")) {
				asked.push(`${request.method()} ${request.headers().accept ?? ""}`);
				answered.push(response.headers()["content-type"]?.split(";")[0] ?? "");
			}
		});
		const { count } = await serverTally(page);

		await page.click("#tally-fetch");
		await page.waitForSelector(`#tally-fetcher:text("idle ${count + 1}")`);
		await page.click("#tally-next");
		await page.waitForFunction(() => location.search === "?next");
		await page.waitForSelector(`#tally-page:text("Page ${count + 2}")`);

		const accept = "application/vnd.ebi+json, text/x-component";

		expect(new Set(asked)).toStrictEqual(new Set([`POST ${accept}`, `GET ${accept}`]));
		// The fetcher's data and the form's redirect are JSON text; each page read holds segments.
		expect(answered.filter((type) => type !== "text/x-component")).toStrictEqual([
			"application/vnd.ebi+json",
			"application/vnd.ebi+json",
		]);

		await page.close();
	});

	it("a navigation payload is Flight on each host, and a splat param has no /_ebi", async () => {
		const answer = async (fixture: Fixture, path: string): Promise<string> => {
			const response = await fetch(`${base(fixture)}${path}`, { headers: tabBuild(fixture) });
			const type = response.headers.get("content-type")?.split(";")[0];
			const body = await response.text();
			// The page renders `files {params["*"]}`; Flight sends the param as its own string.
			const splat = /"files ","(?<splat>[^"]*)"/u.exec(body)?.groups?.splat;
			return [response.status, type, response.headers.get("cache-control"), splat]
				.filter((part) => part != null)
				.join(" ");
		};
		const flight = "200 text/x-component private, no-store";
		const hosts = ["site", "site-app-server", "site-vercel"] as const;
		const answers = async (path: string): Promise<string[]> =>
			Promise.all(hosts.map(async (fixture) => answer(fixture, path)));

		expect({
			// `/about` is a static page on each host's CDN or file stage; its payload is not.
			about: await answers("/about/_ebi"),
			root: await answers("/_ebi"),
			splat: await answers("/files/a/b/_ebi"),
		}).toStrictEqual({
			about: [flight, flight, flight],
			root: [flight, flight, flight],
			splat: [`${flight} a/b`, `${flight} a/b`, `${flight} a/b`],
		});
	});

	it("the root's headers reach a static, a PPR, and a dynamic page on app-server and Vercel", async () => {
		const preload = "</fonts/ebi.woff2>; rel=preload; as=font; crossorigin";
		const sent = async (fixture: Fixture, path: string): Promise<(string | null)[]> => {
			const response = await fetch(base(fixture) + path);
			await response.text();
			return [
				response.headers.get("link"),
				response.headers.get("x-page"),
				response.headers.get("x-ebi"),
			];
		};
		const hosts = ["site-app-server", "site-vercel"] as const;
		const pages = { about: "/about", pricing: "/pricing", contact: "/contact" };
		const got = Object.fromEntries(
			await Promise.all(
				Object.entries(pages).map(async ([name, path]) => [
					name,
					await Promise.all(hosts.map(async (fixture) => sent(fixture, path))),
				]),
			),
		);

		// `/about` is a static file, and its own `headers` keeps the root's from `parentHeaders`.
		expect(got).toStrictEqual({
			about: [
				[preload, "about", null],
				[preload, "about", null],
			],
			pricing: [
				[preload, null, "ppr"],
				[preload, null, "ppr"],
			],
			contact: [
				[preload, null, null],
				[preload, null, null],
			],
		});
	});

	it("each cookie goes out once in order, and a document with a cookie stays private", async () => {
		const page = await fetch(`${base("errors")}/hdr`);
		const missing = await fetch(`${base("errors")}/nowhere`);
		await Promise.all([page.text(), missing.text()]);

		expect({
			cookies: page.headers.getSetCookie(),
			cache: page.headers.get("cache-control"),
			page: page.headers.get("x-page"),
			missing: [missing.status, missing.headers.get("x-layout")],
		}).toStrictEqual({
			// The layout's loader cookie, the page's update, then the layout's own from `headers`.
			cookies: ["view=compact; Path=/", "view=expanded; Path=/", "lang=en; Path=/"],
			cache: "private, no-store",
			page: "hdr",
			missing: [404, "root"],
		});
	});

	it("an error page takes the headers of the route whose boundary renders it", async () => {
		const sent = async (path: string): Promise<unknown[]> => {
			const response = await fetch(`${base("errors")}${path}`);
			const html = await response.text();
			return [
				response.status,
				response.headers.get("x-view"),
				response.headers.get("x-cause"),
				html.includes('id="fallback-error"'),
			];
		};

		expect({
			loader: await sent("/fallback"),
			render: await sent("/fallback-render"),
			two: await sent("/fallback-two"),
			client: await sent("/fallback-client?tab=bad"),
			clientOwn: await sent("/fallback-client-own?tab=bad"),
		}).toStrictEqual({
			// The layout's boundary renders, so its `headers` wins and sees the 503's headers.
			loader: [503, "fallback", "down", true],
			// A component that throws while it renders: the same boundary, with no error headers.
			render: [500, "fallback", "none", true],
			// A layout that fails with a plain error above a page that throws a 503: the boundary gets
			// the 503's headers, as in React Router.
			two: [500, "fallback", "down", true],
			// A client page's 400 with no boundary of its own: the outer layout's boundary renders.
			client: [400, "fallback", "none", true],
			// A client page with its own boundary: the walk stops there, so the layout above it wins.
			clientOwn: [400, "mid", null, false],
		});
	});

	it("a prerendered page whose headers set a cookie stops the build", async () => {
		const root = join(fixturesDirectory, ".prerender-cookie");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "errors"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const routesFile = join(root, "routes.ts");
		writeFileSync(
			routesFile,
			readFileSync(routesFile, "utf8").replace(
				'import("./app/index.tsx") }),',
				'import("./app/index.tsx"), prerender: true }),',
			),
		);
		writeFileSync(
			join(root, "app", "docs.tsx"),
			`${readFileSync(join(root, "app", "docs.tsx"), "utf8")}\nexport function headers() {\n\treturn { "set-cookie": "seen=1" };\n}\n`,
		);
		try {
			await expect(buildFixture(".prerender-cookie")).rejects.toThrow(
				/EBI_PRERENDER_SET_COOKIE.*route `docs`/su,
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it.each(["#keep-scroll-link", "#keep-scroll-compat", "#keep-scroll-navigate"])(
		"%s keeps the offset, and back and forward still restore each page's own",
		async (selector) => {
			const { page } = await openPage("site", "/about");
			await page.evaluate(() => {
				globalThis.scrollTo(0, 1200);
			});
			await page.evaluate((target) => {
				document.querySelector<HTMLElement>(target)?.click();
			}, selector);
			await page.waitForSelector("h1:text('Pricing')");

			await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(1200);

			await page.evaluate(() => {
				globalThis.scrollTo(0, 500);
			});
			await page.goBack();
			await page.waitForSelector("h1:text('About')");

			await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(1200);

			await page.goForward();
			await page.waitForSelector("h1:text('Pricing')");

			await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(500);

			await page.close();
		},
	);

	it.each(["#vt-link", "#vt-compat", "#vt-navigate"])(
		"%s shows the page in a view transition, and useViewTransitionState names it in both snapshots",
		async (selector) => {
			const page = await browser.newPage();
			// Why a wrapper: the test reads the DOM that each snapshot of the transition takes.
			await page.addInitScript(() => {
				const start = document.startViewTransition.bind(document);
				const seen: { before: unknown[]; after: unknown[] } = { before: [], after: [] };
				Object.assign(globalThis, { seen });
				const read = (): unknown => [
					document.querySelector("h1")?.textContent,
					document.querySelector<HTMLElement>("#vt-pricing")?.dataset.moving != null,
				];
				document.startViewTransition = (
					update?: ViewTransitionUpdateCallback | StartViewTransitionOptions,
				) =>
					start(async () => {
						seen.before.push(read());
						await (update as ViewTransitionUpdateCallback)();
						seen.after.push(read());
					});
			});
			await page.goto(`${base("site")}/about`, { waitUntil: "networkidle" });
			await page.evaluate((target) => {
				document.querySelector<HTMLElement>(target)?.click();
			}, selector);
			await page.waitForSelector("h1:text('Pricing')");
			// Why attached: the span is empty, so it is never visible.
			await page.waitForSelector("#vt-pricing:not([data-moving])", { state: "attached" });

			await expect(
				page.evaluate(() => (globalThis as unknown as { seen: unknown }).seen),
			).resolves.toStrictEqual({
				before: [["About", true]],
				after: [["Pricing", true]],
			});

			await page.close();
		},
	);

	it("a view transition that a newer one skips shows the page, with no unhandled rejection", async () => {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const start = document.startViewTransition.bind(document);
			const rejections: unknown[] = [];
			Object.assign(globalThis, { rejections });
			addEventListener("unhandledrejection", (event) => {
				rejections.push(String(event.reason));
			});
			// Why a second transition at once: it skips the router's, as a fast second click does.
			document.startViewTransition = (
				update?: ViewTransitionUpdateCallback | StartViewTransitionOptions,
			) => {
				const transition = start(update);
				start(() => {});
				return transition;
			};
		});
		await page.goto(`${base("site")}/about`, { waitUntil: "networkidle" });
		await page.click("#vt-link");
		await page.waitForSelector("h1:text('Pricing')");
		await page.waitForSelector("#vt-pricing:not([data-moving])", { state: "attached" });
		// Why a frame: the browser reports an unhandled rejection after the microtasks.
		await page.evaluate(
			async () =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() => {
						resolve();
					});
				}),
		);

		await expect(
			page.evaluate(() => (globalThis as unknown as { rejections: unknown[] }).rejections),
		).resolves.toStrictEqual([]);

		await page.close();
	});

	it.each(["before", "after"] as const)(
		"back %s the browser calls the update of a view transition keeps the page on screen and ends the transition",
		async (order) => {
			type Counts = { started: number; updating: number; ended: number };
			const page = await browser.newPage();
			await page.addInitScript((untilBack) => {
				const start = document.startViewTransition.bind(document);
				const transitions = { started: 0, updating: 0, ended: 0 };
				Object.assign(globalThis, { transitions });
				// Why the timer: the router's own listener for the event runs first.
				const back = new Promise<void>((resolve) => {
					addEventListener("popstate", () => {
						setTimeout(resolve, 0);
					});
				});
				document.startViewTransition = (
					update?: ViewTransitionUpdateCallback | StartViewTransitionOptions,
				) => {
					transitions.started += 1;
					const transition = start(async () => {
						// Why the wait: the browser calls the update in a later frame, which can come after back.
						if (untilBack) {
							await back;
						}
						transitions.updating += 1;
						await (update as ViewTransitionUpdateCallback)();
					});
					const end = (): void => {
						transitions.ended += 1;
					};
					transition.finished.then(end, end);
					return transition;
				};
			}, order === "before");
			await page.goto(`${base("site")}/about`, { waitUntil: "networkidle" });
			// Why the hold: the next page's render suspends, so the view transition waits for its commit.
			await page.evaluate(() => {
				const { promise, resolve } = Promise.withResolvers<null>();
				Reflect.set(globalThis, "ebiHold", promise);
				Reflect.set(globalThis, "ebiRelease", () => {
					Reflect.deleteProperty(globalThis, "ebiHold");
					resolve(null);
				});
				document.querySelector("#vt-link")?.setAttribute("href", "/contact");
			});
			const counts = async (): Promise<Counts> =>
				page.evaluate(() => (globalThis as unknown as { transitions: Counts }).transitions);
			// Why a timer and not a frame: the browser draws no frame while a view transition updates.
			const until = async (check: () => boolean): Promise<unknown> =>
				page.waitForFunction(check, undefined, { polling: 50, timeout: 2000 });
			await page.evaluate(() => {
				document.querySelector<HTMLElement>("#vt-link")?.click();
			});
			await until(() => location.pathname === "/contact");
			if (order === "after") {
				await until(
					() => (globalThis as unknown as { transitions: Counts }).transitions.updating === 1,
				);
			}
			const waiting = await counts();
			await page.goBack();
			await until(() => location.pathname === "/about");
			// Why before the release, in 2 s: an update that still waits for the page ends only when the
			// browser's own limit of 4 s cuts it off, and the page is frozen until then.
			await until(() => (globalThis as unknown as { transitions: Counts }).transitions.ended === 1);
			const title = await page.textContent("h1");
			await page.evaluate(() => {
				(Reflect.get(globalThis, "ebiRelease") as () => void)();
			});
			await coldClick(page, "/pricing");
			await page.waitForSelector("h1:text('Pricing')");

			expect(waiting).toStrictEqual({ started: 1, updating: order === "after" ? 1 : 0, ended: 0 });
			expect(title).toBe("About");
			// The page that waited did not commit after its release, and no other transition started.
			await expect(counts()).resolves.toStrictEqual({ started: 1, updating: 1, ended: 1 });
			await expect(page.locator("h1").allTextContents()).resolves.toStrictEqual(["Pricing"]);

			await page.close();
		},
	);

	it("a viewTransition navigation shows the page with no transition when the visitor prefers reduced motion", async () => {
		const page = await browser.newPage({ reducedMotion: "reduce" });
		await page.addInitScript(() => {
			const start = document.startViewTransition.bind(document);
			Object.assign(globalThis, { started: 0 });
			document.startViewTransition = (
				update?: ViewTransitionUpdateCallback | StartViewTransitionOptions,
			) => {
				(globalThis as unknown as { started: number }).started += 1;
				return start(update);
			};
		});
		await page.goto(`${base("site")}/about`, { waitUntil: "networkidle" });
		await page.click("#vt-link");
		await page.waitForSelector("h1:text('Pricing')");

		await expect(
			page.evaluate(() => (globalThis as unknown as { started: number }).started),
		).resolves.toBe(0);

		await page.close();
	});

	/** The text of the router's live region, or null when the page has none. */
	async function announced(page: Page): Promise<string | null> {
		return page.evaluate(
			() => document.querySelector('[aria-live="assertive"]')?.textContent ?? null,
		);
	}

	async function focused(page: Page): Promise<string> {
		return page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName || "");
	}

	it("loads the document of a page whose payload server is another build or app", async () => {
		const { page, requests } = await openPage("site", "/");
		// Why: the tab names its build, so a server of another deploy, or another app on the origin
		// whose `*` route matches the path, must not answer with its own payload.
		const sent: (string | undefined)[] = [];
		const statuses: number[] = [];
		await page.route(
			(url) => url.pathname === "/contact/_ebi",
			async (route) => {
				const headers = route.request().headers();
				sent.push(headers["x-ebi-build"]);
				const response = await route.fetch({
					headers: { ...headers, "x-ebi-build": "/assets/ebi/other/" },
				});
				statuses.push(response.status());
				await route.fulfill({ response });
			},
		);
		await coldClick(page, "/contact");
		await page.waitForFunction(() => location.pathname === "/contact");
		await page.waitForSelector("h1:text('Contact')");

		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatch(/^\/assets\/ebi\/[\da-f]{16}\/$/u);
		expect(sent[0]).toBe(tabBuild("site")["x-ebi-build"]);
		expect(statuses).toStrictEqual([409]);
		expect(requests.filter((path) => path.startsWith("/contact"))).toStrictEqual([
			expect.stringMatching(/^\/contact\/_ebi\?/u),
			"/contact",
		]);

		await page.close();
	});

	it("a submit whose answer is of another build, or from a tab before the check, loads the form's page", async () => {
		for (const swap of ["request", "response"] as const) {
			const { page, requests } = await openPage("site", "/contact");
			let posts = 0;
			await page.route(
				(url) => url.pathname === "/contact",
				async (route) => {
					if (route.request().method() !== "POST") {
						await route.fallback();
						return;
					}
					posts += 1;
					// A tab from before the check sends no build. A server of another build names its own.
					const { "x-ebi-build": _sent, ...headers } = route.request().headers();
					const response = await route.fetch(swap === "request" ? { headers } : {});
					await route.fulfill({
						response,
						headers: {
							...response.headers(),
							...(swap === "response" && { "x-ebi-build": "/assets/ebi/other/" }),
						},
					});
				},
			);
			await page.evaluate(() => Object.assign(globalThis, { kept: true }));
			await page.fill('input[name="email"]', "not-an-email");
			const loaded = page.waitForEvent("load");
			await page.click('button[type="submit"]');
			await loaded;
			await page.waitForSelector("h1:text('Contact')");

			// The action ran once, its data does not show, and the page came from a document load.
			expect({
				posts,
				error: await page.locator("#error").count(),
				kept: await page.evaluate(() => "kept" in globalThis),
				// The first load, the POST, and the document load.
				contact: requests.filter((path) => path === "/contact").length,
			}).toStrictEqual({ posts: 1, error: 0, kept: false, contact: 3 });

			await page.close();
		}
	});

	it("a navigation reads out the new page's title and starts the next Tab at the top; back does too", async () => {
		const { page } = await openPage("site", "/");

		// Why empty and there: a screen reader skips the text of a region that comes in with its text.
		await expect(announced(page)).resolves.toBe("");

		await page.click('a[href="/about"]');
		await page.waitForSelector("h1:text('About')");

		// Why "About", not the home title: the router reads the title after the new head commits.
		await expect(announced(page)).resolves.toBe("About");
		await expect(focused(page)).resolves.toBe("BODY");

		await page.goBack();
		await page.waitForSelector("h1:text('About')", { state: "detached" });

		await expect(announced(page)).resolves.toBe("ebi site fixture");

		await page.close();
	});

	it("preventScrollReset keeps the focus, and a search-only change reads out nothing", async () => {
		const { page } = await openPage("site", "/search");
		await page.locator("#search").pressSequentially("ab");
		await page.waitForFunction(() => location.search === "?q=ab");

		await expect(focused(page)).resolves.toBe("search");
		await expect(page.inputValue("#search")).resolves.toBe("ab");
		await expect(announced(page)).resolves.toBe("");

		await page.close();
	});

	it("a redirect reads out its target once, and a blocked navigation reads out nothing", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			document
				.querySelector<HTMLAnchorElement>('a[href="/contact"]')
				?.setAttribute("href", "/moved");
		});
		await coldClick(page, "/moved");
		// Why the page's own element: the address bar moves before the page renders.
		await page.waitForSelector("#region");

		await expect(announced(page)).resolves.toBe("ebi site fixture");
		await expect(focused(page)).resolves.toBe("BODY");

		await page.goto(`${base("site")}/draft`, { waitUntil: "networkidle" });
		await page.fill("#draft", "unsaved");
		await coldClick(page, "/about");
		await page.waitForSelector("#blocked");

		await expect(announced(page)).resolves.toBe("");
		await expect(focused(page)).resolves.toBe("draft");

		await page.close();
	});

	it("a push that redirects pushes the target, keeps the offset, and back returns to the page before", async () => {
		const { page } = await openPage("site", "/about");
		const length = await page.evaluate(() => history.length);
		// Why: the push must leave the entry on screen as it is, with the app's own state in it.
		await page.evaluate(() => {
			history.replaceState({ ...(history.state as object), app: "kept" }, "");
			globalThis.scrollTo(0, 1200);
			document.querySelector<HTMLElement>("#keep-scroll-moved")?.click();
		});
		await page.waitForSelector("h1:text('Pricing')");

		await expect(
			page.evaluate(() => [location.pathname, globalThis.scrollY, history.length]),
		).resolves.toStrictEqual(["/pricing", 1200, length + 1]);

		await page.goBack();
		await page.waitForSelector("h1:text('About')");

		await expect(
			page.evaluate(() => [
				location.pathname,
				globalThis.scrollY,
				(history.state as { app?: string }).app,
			]),
		).resolves.toStrictEqual(["/about", 1200, "kept"]);

		await page.close();
	});

	it("a replace that redirects stays a replace", async () => {
		const { page } = await openPage("site", "/about");
		const length = await page.evaluate(() => history.length);
		await page.click("#replace-moved");
		await page.waitForSelector("h1:text('Pricing')");

		await expect(page.evaluate(() => [location.pathname, history.length])).resolves.toStrictEqual([
			"/pricing",
			length,
		]);

		await page.close();
	});

	it("a redirect on back pushes its target after the entry that the visitor went to, as in React Router", async () => {
		const { page } = await openPage("site", "/about");
		// Why the router's state: back to `/moved` must look like back to an entry that the router added.
		await page.evaluate(() => {
			const { idx } = history.state as { idx: number };
			history.pushState({ ebi: 1, idx: idx + 1 }, "", "/moved");
			history.pushState({ ebi: 2, idx: idx + 2 }, "", "/about#again");
		});
		await page.goBack();
		await page.waitForSelector("h1:text('Pricing')");

		// Why the Navigation API: it lists each entry, so a replace and a push look different.
		await expect(
			page.evaluate(() => ({
				entries: navigation
					.entries()
					.slice(-3)
					.map((entry) => {
						const url = new URL(entry.url ?? "");
						return url.pathname + url.hash;
					}),
				forward: navigation.canGoForward,
			})),
		).resolves.toStrictEqual({ entries: ["/about", "/moved", "/pricing"], forward: false });

		await page.close();
	});

	it("a replace that redirects to a document replaces the entry", async () => {
		const { page } = await openPage("site", "/pricing");
		const length = await page.evaluate(() => history.length);
		// Why the mark: the check must read the new document. Why `/pricing`: Chrome turns a load of the
		// URL on screen into a replace.
		await page.evaluate(() => {
			Reflect.set(globalThis, "ebiOldDocument", true);
		});
		await page.click("#replace-leave");
		await page.waitForFunction(() => Reflect.get(globalThis, "ebiOldDocument") !== true);
		await page.waitForSelector("h1:text('About')");

		await expect(page.evaluate(() => history.length)).resolves.toBe(length);

		await page.close();
	});

	it("a link that keeps the offset goes to the fragment of the next page", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			globalThis.scrollTo(0, 1200);
		});
		await coldClick(page, "/pricing#plans");
		await page.waitForSelector("h1:text('Pricing')");
		await page.waitForFunction(() => globalThis.scrollY !== 1200);

		await expect(
			page.evaluate(
				() => Math.abs(document.querySelector("#plans")?.getBoundingClientRect().top ?? 99) < 1,
			),
		).resolves.toBe(true);

		await page.close();
	});

	it("a blocker stops a link with no request, and reset keeps the page", async () => {
		const { page, requests } = await openPage("site", "/draft");
		await page.fill("#draft", "unsaved");
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/about");
			await page.waitForSelector("#blocked:text('/about')");
		});

		expect(during).toStrictEqual([]);
		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/draft");

		await page.click("#reset");
		await page.waitForSelector("#unblocked");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/draft");
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("a blocker stops navigate(), and proceed goes on", async () => {
		const { page } = await openPage("site", "/draft");
		await page.fill("#draft", "unsaved");
		await page.click("#draft-navigate");
		await page.waitForSelector("#blocked:text('/pricing')");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/draft");

		await page.click("#proceed");
		await page.waitForSelector("h1:text('Pricing')");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/pricing");

		await page.close();
	});

	it("a blocker stops back, reset stays, and proceed goes back", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/about"]')?.setAttribute("href", "/draft");
		});
		await coldClick(page, "/draft");
		await page.waitForSelector("#draft");
		await page.fill("#draft", "unsaved");
		const length = await page.evaluate(() => history.length);
		await page.goBack();
		await page.waitForSelector("#blocked:text('/about')");
		await page.waitForFunction(() => location.pathname === "/draft");

		await page.click("#reset");
		await page.waitForSelector("#unblocked");

		await expect(page.evaluate(() => [location.pathname, history.length])).resolves.toStrictEqual([
			"/draft",
			length,
		]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.goBack();
		await page.waitForSelector("#blocked:text('/about')");
		await page.click("#proceed");
		await page.waitForSelector("h1:text('About')");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/about");

		await page.goForward();
		await page.waitForSelector("#draft");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/draft");

		await page.close();
	});

	it("two quick backs on a blocked page keep the address, the page, and the prompt on it", async () => {
		const { page } = await openPage("site", "/about");
		await coldClick(page, "/pricing");
		await page.waitForSelector("h1:text('Pricing')");
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/about"]')?.setAttribute("href", "/draft");
		});
		await coldClick(page, "/draft");
		await page.waitForSelector("#draft");
		await page.fill("#draft", "unsaved");
		await page.evaluate(() => {
			history.back();
			history.back();
		});
		await page.waitForSelector("#blocked");
		// Why the wait: each traversal that the browser queued must land before the check.
		await page.waitForTimeout(500);

		await expect(
			page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.click("#proceed");
		await page.waitForSelector("h1:text('Pricing')");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/pricing");

		await page.close();
	});

	it("a pending navigation does not replace the page after a blocked back", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/about"]')?.setAttribute("href", "/draft");
		});
		await coldClick(page, "/draft");
		await page.waitForSelector("#draft");
		const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		await page.route(
			(url) => url.pathname !== "/contact" && url.href.includes("contact"),
			async (route) => {
				sent.resolve(undefined);
				await held;
				await route.continue().catch(() => undefined);
			},
		);
		await coldClick(page, "/contact");
		await sent.promise;
		await page.fill("#draft", "unsaved");
		await page.goBack();
		await page.waitForSelector("#blocked:text('/about')");
		await page.click("#reset");
		release(undefined);
		await page.waitForTimeout(300);

		await expect(
			page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("a blocker sees the fragment of the page on screen, on a link and on back", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/about"]')?.setAttribute("href", "/draft");
		});
		await coldClick(page, "/draft");
		await page.waitForSelector("#draft");
		await page.fill("#draft", "unsaved");
		await page.click("#editor");
		await page.waitForFunction(() => location.hash === "#editor");
		await page.click('a[href="/pricing"]');
		await page.waitForSelector("#blocked:text('/pricing')");

		await expect(page.textContent("#from")).resolves.toBe("/draft#editor");

		await page.click("#reset");
		await page.evaluate(() => {
			history.go(-2);
		});
		await page.waitForSelector("#blocked:text('/about')");

		await expect(page.textContent("#from")).resolves.toBe("/draft#editor");

		await page.close();
	});

	it("proceed after a fragment that the visitor adds goes to the entry that the prompt names", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/about"]')?.setAttribute("href", "/draft");
		});
		await coldClick(page, "/draft");
		await page.waitForSelector("#draft");
		await page.fill("#draft", "unsaved");
		await page.goBack();
		await page.waitForSelector("#blocked:text('/about')");
		await page.waitForFunction(() => location.pathname === "/draft");
		await page.click("#editor");
		await page.waitForFunction(() => location.hash === "#editor");
		await page.click("#proceed");
		await page.waitForSelector("h1:text('About')");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/about");

		await page.close();
	});

	it("a proceed that the visitor saved does nothing after reset", async () => {
		const { page, requests } = await openPage("site", "/draft");
		await page.fill("#draft", "unsaved");
		await coldClick(page, "/about");
		await page.waitForSelector("#blocked:text('/about')");
		await page.click("#save-proceed");
		await page.click("#reset");
		const during = await requestsDuring(requests, async () => {
			await page.click("#stale-proceed");
			await page.waitForTimeout(300);
		});

		expect(during).toStrictEqual([]);
		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/draft");

		await page.close();
	});

	it("a full replace of the same URL ends the prompt, and its saved proceed sends no POST", async () => {
		const { page } = await openPage("site", "/draft");
		const posts: string[] = [];
		page.on("request", (request) => {
			if (request.method() === "POST") {
				posts.push(new URL(request.url()).pathname);
			}
		});
		await page.fill("#draft", "unsaved");
		await page.click("#self-submit");
		await page.waitForSelector("#blocked");
		await page.click("#save-proceed");
		// Why empty: a clean page lets the replace through while the old prompt is open.
		await page.fill("#draft", "");
		await page.click("#draft-reload");
		await page.waitForSelector("#unblocked");
		await page.click("#stale-proceed");
		await page.waitForTimeout(300);

		expect(posts).toStrictEqual([]);

		await page.close();
	});

	it("navigate() to a fragment of the page makes no request, and back stays on the page", async () => {
		const { page, requests } = await openPage("site", "/draft");
		await page.fill("#draft", "unsaved");
		const during = await requestsDuring(requests, async () => {
			await page.click("#draft-fragment");
			await page.waitForFunction(() => location.hash === "#editor");
		});

		expect(during).toStrictEqual([]);
		await expect(page.locator("#blocked").count()).resolves.toBe(0);

		await page.goBack();
		await page.waitForFunction(() => location.hash === "");

		await expect(page.locator("#blocked").count()).resolves.toBe(0);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("with no Navigation API, a blocker still stops a link, and back goes through", async () => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => {
			errors.push(error.message);
		});
		await page.addInitScript(() => {
			Reflect.deleteProperty(globalThis, "navigation");
			Reflect.deleteProperty(Window.prototype, "navigation");
		});
		await page.goto(`${base("site")}/about`, { waitUntil: "networkidle" });
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/about"]')?.setAttribute("href", "/draft");
		});
		await coldClick(page, "/draft");
		await page.waitForSelector("#draft");
		await page.fill("#draft", "unsaved");
		await page.click('a[href="/pricing"]');
		await page.waitForSelector("#blocked");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/draft");

		await page.click("#reset");
		await page.evaluate(() => {
			let pops = 0;
			addEventListener("popstate", () => {
				pops += 1;
				document.body.dataset.pops = String(pops);
			});
		});
		await page.goBack();
		await page.waitForSelector("h1:text('About')");
		// Why the wait: a loop of traversals would show in this time.
		await page.waitForTimeout(300);

		await expect(
			page.evaluate(() => [
				location.pathname,
				document.body.dataset.pops,
				"navigation" in globalThis,
			]),
		).resolves.toStrictEqual(["/about", "1", false]);
		expect(errors).toStrictEqual([]);

		await page.close();
	});

	it("a render that waits does not replace the draft after back, or after a blocked back", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/about"]')?.setAttribute("href", "/draft");
		});
		await coldClick(page, "/draft");
		await page.waitForSelector("#draft");
		const hold = async (): Promise<void> => {
			await page.evaluate(() => {
				const { promise, resolve } = Promise.withResolvers<null>();
				Reflect.set(globalThis, "ebiHold", promise);
				Reflect.set(globalThis, "ebiRelease", () => {
					Reflect.deleteProperty(globalThis, "ebiHold");
					resolve(null);
				});
			});
			await coldClick(page, "/contact");
			await page.waitForFunction(() => location.pathname === "/contact");
		};
		const release = async (): Promise<void> => {
			await page.evaluate(() => {
				(Reflect.get(globalThis, "ebiRelease") as () => void)();
			});
			await page.waitForTimeout(300);
		};

		await hold();
		await page.fill("#draft", "unsaved");
		await page.goBack();
		await page.waitForFunction(() => location.pathname === "/draft");
		await release();

		await expect(
			page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		// Why empty first: a clean page lets the link through, and the text after it is new.
		await page.fill("#draft", "");
		await hold();
		await page.fill("#draft", "unsaved");
		await page.evaluate(() => {
			history.go(-2);
		});
		await page.waitForSelector("#blocked:text('/about')");
		await page.click("#reset");
		await page.waitForFunction(() => location.pathname === "/draft");
		await release();

		await expect(
			page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		// Why: back to this entry later must show the draft, not the page that the visitor canceled.
		await page.fill("#draft", "");
		await coldClick(page, "/pricing");
		await page.waitForSelector("h1:text('Pricing')");
		await page.goBack();
		await page.waitForFunction(() => location.pathname === "/draft");
		await page.waitForTimeout(300);

		await expect(page.textContent("h1")).resolves.toBe("Draft");

		await page.close();
	});

	it("an older read does not replace the draft after a blocked link", async () => {
		const { page } = await openPage("site", "/draft");
		const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		await page.route(
			(url) => url.pathname !== "/contact" && url.href.includes("contact"),
			async (route) => {
				sent.resolve(undefined);
				await held;
				await route.continue().catch(() => undefined);
			},
		);
		await coldClick(page, "/contact");
		await sent.promise;
		await page.fill("#draft", "unsaved");
		await coldClick(page, "/pricing");
		await page.waitForSelector("#blocked:text('/pricing')");
		await page.click("#reset");
		release(undefined);
		await page.waitForTimeout(300);

		await expect(
			page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("an older read does not replace the draft after navigate() to a fragment", async () => {
		const { page } = await openPage("site", "/draft");
		const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		await page.route(
			(url) => url.pathname !== "/contact" && url.href.includes("contact"),
			async (route) => {
				sent.resolve(undefined);
				await held;
				await route.continue().catch(() => undefined);
			},
		);
		await coldClick(page, "/contact");
		await sent.promise;
		await page.fill("#draft", "unsaved");
		await page.click("#draft-fragment");
		await page.waitForFunction(() => location.hash === "#editor");
		release(undefined);
		await page.waitForTimeout(300);

		await expect(
			page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("a replace that waits to render gives the entry back to the draft after a block", async () => {
		const { page } = await openPage("site", "/draft");
		await page.evaluate(() => {
			const { promise, resolve } = Promise.withResolvers<null>();
			Reflect.set(globalThis, "ebiHold", promise);
			Reflect.set(globalThis, "ebiRelease", () => {
				Reflect.deleteProperty(globalThis, "ebiHold");
				resolve(null);
			});
		});
		await page.click("#draft-replace");
		await page.waitForFunction(() => location.pathname === "/contact");
		await page.fill("#draft", "unsaved");
		await coldClick(page, "/pricing");
		await page.waitForSelector("#blocked:text('/pricing')");
		await page.click("#reset");
		await page.evaluate(() => {
			(Reflect.get(globalThis, "ebiRelease") as () => void)();
		});
		await page.waitForTimeout(300);

		await expect(
			page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("a blocked back after a replace that waits shows the draft at its own URL", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/about"]')?.setAttribute("href", "/draft");
		});
		await coldClick(page, "/draft");
		await page.waitForSelector("#draft");
		await page.evaluate(() => {
			const { promise, resolve } = Promise.withResolvers<null>();
			Reflect.set(globalThis, "ebiHold", promise);
			Reflect.set(globalThis, "ebiRelease", () => {
				Reflect.deleteProperty(globalThis, "ebiHold");
				resolve(null);
			});
		});
		await page.click("#draft-replace");
		await page.waitForFunction(() => location.pathname === "/contact");
		await page.fill("#draft", "unsaved");
		await page.goBack();
		await page.waitForSelector("#blocked:text('/about')");
		await page.click("#reset");
		await page.evaluate(() => {
			(Reflect.get(globalThis, "ebiRelease") as () => void)();
		});
		await page.waitForTimeout(300);

		await expect(
			page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.reload({ waitUntil: "networkidle" });

		await expect(page.textContent("h1")).resolves.toBe("Draft");

		await page.close();
	});

	it("proceed to a forward entry that a fragment dropped keeps the draft", async () => {
		const { page } = await openPage("site", "/draft");
		await coldClick(page, "/pricing");
		await page.waitForSelector("h1:text('Pricing')");
		await page.goBack();
		await page.waitForSelector("#draft");
		await page.fill("#draft", "unsaved");
		await page.goForward();
		await page.waitForSelector("#blocked:text('/pricing')");
		await page.waitForFunction(() => location.pathname === "/draft");
		await page.click("#editor");
		await page.waitForFunction(() => location.hash === "#editor");
		await page.click("#proceed");
		await page.waitForTimeout(300);

		await expect(page.evaluate(() => location.pathname + location.hash)).resolves.toBe(
			"/draft#editor",
		);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("a blocker stops a POST to the page on screen, also with a fragment, as a replace", async () => {
		const { page } = await openPage("site", "/draft#editor");
		const posts: string[] = [];
		page.on("request", (request) => {
			if (request.method() === "POST") {
				posts.push(new URL(request.url()).pathname);
			}
		});
		await page.fill("#draft", "unsaved");
		await page.click("#self-submit");
		await page.waitForSelector("#blocked");

		expect(posts).toStrictEqual([]);
		await expect(page.textContent("#action")).resolves.toBe("REPLACE");

		await page.close();
	});

	it("a fetcher follows its redirect past a blocker", async () => {
		const { page } = await openPage("site", "/draft");
		await page.fill("#draft", "unsaved");
		await page.click("#fetcher-subscribe");
		await page.waitForSelector("h1:text('Thanks')");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/thanks");

		await page.close();
	});

	it("a blocker stops a useSubmit POST, and proceed sends it", async () => {
		const { page } = await openPage("site", "/draft");
		const posts: string[] = [];
		page.on("request", (request) => {
			if (request.method() === "POST") {
				posts.push(new URL(request.url()).pathname);
			}
		});
		await page.fill("#draft", "unsaved");

		await page.click("#draft-use-submit");
		await page.waitForSelector("#blocked:text('/contact')");

		expect(posts).toStrictEqual([]);

		await page.click("#proceed");
		await page.waitForSelector("h1:text('Thanks')");

		expect(posts).toStrictEqual(["/contact"]);

		await page.close();
	});

	it("a useSubmit POST that a blocker stops ends its promise when the visitor stays", async () => {
		const { page, requests } = await openPage("site", "/draft");
		await page.fill("#draft", "unsaved");

		const during = await requestsDuring(requests, async () => {
			await page.click("#draft-use-submit");
			await page.waitForSelector("#blocked:text('/contact')");
			await page.click("#reset");
			await page.waitForSelector("#draft-note:text('submit ended')");
		});

		expect(during).toStrictEqual([]);
		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/draft");

		await page.close();
	});

	it("a fetcher's redirect after the visitor went to another page keeps that page and its draft", async () => {
		const { page, requests } = await openPage("site", "/draft");
		const post = await holdPost(page, "/contact");
		await page.click("#fetcher-subscribe");
		await post.sent;
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/draft?second";
			link.textContent = "Second";
			document.body.prepend(link);
		});
		await coldClick(page, "/draft?second");
		await page.waitForFunction(() => location.search === "?second");
		await page.waitForSelector("#unblocked");
		await page.fill("#draft", "unsaved");

		const during = await requestsDuring(requests, async () => {
			post.release();
			await page.waitForResponse((response) => PAYLOAD.test(new URL(response.url()).pathname));
			await settle(page);
		});

		await expect(
			page.evaluate(() => [
				location.pathname + location.search,
				document.querySelector("h1")?.textContent,
			]),
		).resolves.toStrictEqual(["/draft?second", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");
		// Why the path and search: the reload must read the page on screen, not the fetcher's.
		expect(during.filter((path) => PAYLOAD.test(path))).toStrictEqual([
			expect.stringMatching(/^\/draft\/_ebi\?second(?:&|$)/u),
		]);

		await page.close();
	});

	it("a fetcher's late HTTP redirect after the visitor went to another page keeps that page and its draft", async () => {
		const { page } = await openPage("site", "/draft");
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		await page.route(
			(url) => url.pathname === "/contact",
			async (route) => {
				if (route.request().method() !== "POST") {
					await route.continue();
					return;
				}
				sent.resolve(undefined);
				await held.promise;
				// Why by hand: middleware, such as a session check, answers with a plain 302.
				await route
					.fulfill({ status: 302, headers: { location: "/contact" } })
					.catch(() => undefined);
			},
		);
		await page.click("#fetcher-subscribe");
		await sent.promise;
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/draft?second";
			link.textContent = "Second";
			document.body.prepend(link);
		});
		await coldClick(page, "/draft?second");
		await page.waitForFunction(() => location.search === "?second");
		await page.waitForSelector("#unblocked");
		await page.fill("#draft", "unsaved");

		held.resolve(undefined);
		await settle(page);
		await settle(page);

		await expect(
			page.evaluate(() => [
				location.pathname + location.search,
				document.querySelector("h1")?.textContent,
			]),
		).resolves.toStrictEqual(["/draft?second", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("a fetcher on the page that a navigation leaves does not redirect from the next page", async () => {
		const { page } = await openPage("site", "/tally");
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/draft";
			link.textContent = "Draft";
			document.body.prepend(link);
		});
		const hold = await holdPayload(page, "/draft");
		const post = await holdPost(page, "/tally");
		await coldClick(page, "/draft");
		await hold.sent;

		await page.click("#tally-fetch-done");
		await post.sent;
		hold.release();
		await page.waitForSelector("#unblocked");
		await page.fill("#draft", "unsaved");
		post.release();
		await settle(page);
		await settle(page);

		await expect(
			page.evaluate(() => [
				location.pathname + location.hash,
				document.querySelector("h1")?.textContent,
			]),
		).resolves.toStrictEqual(["/draft", "Draft"]);
		await expect(page.inputValue("#draft")).resolves.toBe("unsaved");

		await page.close();
	});

	it("a pointer click that a blocker stops makes no request, also after the intent delay", async () => {
		const { page, requests } = await openPage("site", "/draft");
		await page.fill("#draft", "unsaved");
		const during = await requestsDuring(requests, async () => {
			await page.click('a[href="/about"]');
			await page.waitForSelector("#blocked:text('/about')");
			// Why: the hover's intent timer is 65 ms. A blocked click must cancel it.
			await page.waitForTimeout(300);
		});

		expect(during).toStrictEqual([]);

		await page.close();
	});

	it("a blocker stops a form submit with no POST, and proceed sends one", async () => {
		const { page } = await openPage("site", "/draft");
		const posts: string[] = [];
		page.on("request", (request) => {
			if (request.method() === "POST") {
				posts.push(new URL(request.url()).pathname);
			}
		});
		await page.fill("#draft", "unsaved");
		await page.fill('input[name="email"]', "a@example.com");
		await page.click("#draft-submit");
		await page.waitForSelector("#blocked:text('/contact')");

		expect(posts).toStrictEqual([]);
		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/draft");

		await page.click("#proceed");
		await page.waitForSelector("h1:text('Thanks')");

		expect(posts).toHaveLength(1);

		await page.close();
	});

	it("a blocker that unmounts while it blocks lets the next navigation through", async () => {
		const { page } = await openPage("site", "/draft");
		await page.fill("#draft", "unsaved");
		await coldClick(page, "/about");
		await page.waitForSelector("#blocked");
		await page.click("#drop-guard");
		await coldClick(page, "/about");
		await page.waitForSelector("h1:text('About')");

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/about");

		await page.close();
	});

	it.for([
		["a push", "push"],
		["a fragment, then a push,", "fragment"],
		["an action, then a push,", "action"],
	] as const)(
		"%s while a back's redirect target loads keeps the page on screen under its own entry",
		async ([, before]) => {
			const { page } = await openPage("site", "/about");
			// Why by hand: an entry of the router for `/moved`, whose loader redirects to `/pricing`.
			await page.evaluate(() => {
				const index = Number(Reflect.get(history.state as object, "idx"));
				history.pushState({ ebi: 999, idx: index + 1 }, "", "/moved");
			});
			await coldClick(page, "/contact");
			await page.waitForSelector("h1:text('Contact')");
			const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
			const sent = Promise.withResolvers<undefined>();
			let first = true;
			await page.route(
				(url) => url.pathname !== "/pricing" && url.href.includes("pricing"),
				async (route) => {
					if (first) {
						first = false;
						sent.resolve(undefined);
						await held;
					}
					await route.continue().catch(() => undefined);
				},
			);
			await page.goBack();
			await sent.promise;
			if (before === "fragment") {
				// Why native: the browser adds the fragment's entry while the router still shows Contact.
				await page.evaluate(() => {
					location.hash = "details";
				});
			}
			if (before === "action") {
				// An empty email fails validation, so the action answers with the form on screen.
				await page.evaluate(() => {
					document.querySelector("form")?.setAttribute("action", "/contact");
				});
				await page.click("button[type=submit]");
				await page.waitForSelector("#error");
			}
			await coldClick(page, "/about");
			await page.waitForSelector("h1:text('About')");
			release(undefined);
			await page.goBack();

			// Why the URL and the heading together: the URL changes before the redirect target loads.
			await page.waitForFunction(
				() =>
					location.pathname === "/pricing" &&
					document.querySelector("h1")?.textContent === "Pricing",
			);

			await expect(
				page.evaluate(() => [location.pathname, document.querySelector("h1")?.textContent]),
			).resolves.toStrictEqual(["/pricing", "Pricing"]);

			await page.close();
		},
	);

	it("a client frame's outlet context reaches the page and updates it; a nested plain outlet passes none", async () => {
		const { page } = await openPage("site", "/ctx");
		await page.click("#bump");
		await page.click("#bump");

		await expect(page.textContent("#bump")).resolves.toBe("Count 2");
		await expect(page.locator("#no-child").isVisible()).resolves.toBe(true);

		await page.goto(`${base("site")}/ctx/inner`, { waitUntil: "networkidle" });

		await expect(page.textContent("#inner-context")).resolves.toBe("undefined");

		await page.close();
	});

	// Why both sources: `/ctx` passes another context object, `/ctx/plain` a plain outlet's `undefined`.
	it.each(["/ctx", "/ctx/plain"])(
		"a page that a click from %s shows mounts with its own page's context",
		async (source) => {
			const { page, requests } = await openPage("site", source);
			await hover(page, "/ctx/state");

			const during = await requestsDuring(requests, async () => {
				await page.click('a[href="/ctx/state"]');
				await page.waitForSelector("#ctx-initial");
			});

			expect(during).toStrictEqual([]);
			await expect(page.textContent("#ctx-initial")).resolves.toBe("/ctx/state");

			await page.close();
		},
	);

	it("a server route's error boundary gets its outlet's context and no child route", async () => {
		const { page } = await openPage("site", "/ctx/fail");

		await expect(page.textContent("#ctx-boundary")).resolves.toBe("/ctx/fail|empty");

		await page.close();
	});

	it("a server layout's outlet context goes to the page", async () => {
		const { page } = await openPage("site", "/ctx-server");

		await expect(page.textContent("#server-context")).resolves.toBe(
			"server 1970-01-01T00:00:00.000Z",
		);

		await page.close();
	});

	/** The server's count, and the runs of the layout's loader, which the page does not show. */
	async function serverTally(page: Page): Promise<{ count: number; layoutRuns: number }> {
		return page.evaluate(async () => {
			const response = await fetch("/tally-bump");
			const body: unknown = await response.json();
			return body as { count: number; layoutRuns: number };
		});
	}

	/** Holds the payload requests of a path until `release`. */
	async function holdPayload(
		page: Page,
		pathname: string,
		answer?: { status: number },
	): Promise<{ sent: Promise<undefined>; release: () => void }> {
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		await page.route(
			(url) => url.pathname === `${pathname}/_ebi`,
			async (route) => {
				// Why the server first: the answer holds the data from when the request was sent.
				const response = answer == null ? await route.fetch() : undefined;
				sent.resolve(undefined);
				await held.promise;
				await route.fulfill(response == null ? answer : { response }).catch(() => undefined);
			},
		);
		return {
			sent: sent.promise,
			release: () => {
				held.resolve(undefined);
			},
		};
	}

	/** Lets the page run its timers and commits. */
	async function settle(page: Page): Promise<void> {
		await page.evaluate(async () => {
			await new Promise((resolve) => {
				setTimeout(resolve, 300);
			});
		});
	}

	/** Holds each payload request of a path until `release` of its index, or `open`. */
	async function holdEach(
		page: Page,
		pathname: string,
	): Promise<{
		sent: (index: number) => Promise<undefined>;
		release: (index: number) => void;
		open: () => void;
	}> {
		type Call = { sent: PromiseWithResolvers<undefined>; held: PromiseWithResolvers<undefined> };
		const calls: Call[] = [];
		let opened = false;
		const call = (index: number): Call => {
			calls[index] ??= { sent: Promise.withResolvers(), held: Promise.withResolvers() };
			if (opened) {
				calls[index].held.resolve(undefined);
			}
			return calls[index];
		};
		let count = 0;
		await page.route(
			(url) => url.pathname === `${pathname}/_ebi`,
			async (route) => {
				const held = call(count);
				count += 1;
				// Why the server first: the answer holds the data from when the request was sent.
				const response = await route.fetch();
				held.sent.resolve(undefined);
				await held.held.promise;
				await route.fulfill({ response }).catch(() => undefined);
			},
		);
		return {
			sent: async (index) => call(index).sent.promise,
			release: (index) => {
				call(index).held.resolve(undefined);
			},
			open: () => {
				opened = true;
				for (const held of calls) {
					held.held.resolve(undefined);
				}
			},
		};
	}

	/**
	 * Holds the first POST to a path until `release`. With `early`, the POST waits before it reaches
	 * the server; else the server answers first, and the answer waits.
	 */
	async function holdPost(
		page: Page,
		pathname: string,
		{ early = false }: { early?: boolean } = {},
	): Promise<{ sent: Promise<undefined>; release: () => void }> {
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		let first = true;
		await page.route(
			(url) => url.pathname === pathname,
			async (route) => {
				if (route.request().method() !== "POST" || !first) {
					await route.continue();
					return;
				}
				first = false;
				if (early) {
					sent.resolve(undefined);
					await held.promise;
					await route.continue().catch(() => undefined);
					return;
				}
				const response = await route.fetch();
				sent.resolve(undefined);
				await held.promise;
				await route.fulfill({ response }).catch(() => undefined);
			},
		);
		return {
			sent: sent.promise,
			release: () => {
				held.resolve(undefined);
			},
		};
	}

	it("a submit while the page's Suspense content streams keeps that page on screen", async () => {
		const { page } = await openPage("site", "/items/1");
		await page.waitForSelector("#save:text('Save item 1')");
		const post = await holdPost(page, "/contact");
		try {
			await coldClick(page, "/items/held");
			await page.waitForSelector("#item:text('Loading item')");
			await page.evaluate(() => {
				const form = document.createElement("form");
				form.method = "post";
				form.action = "/contact";
				const button = document.createElement("button");
				button.id = "post-contact";
				form.append(button);
				document.body.prepend(form);
			});
			await page.click("#post-contact");
			await post.sent;
		} finally {
			// Why here: a check that fails must not leave the request of the page open for the next checks.
			await fetch(`${base("site")}/items-release`);
		}

		await page.waitForSelector("#save:text('Save item held')", { timeout: 5000 });

		await expect(page.locator("text=Unexpected Application Error").count()).resolves.toBe(0);

		post.release();
		await page.waitForSelector("h1:text('Contact')");

		await page.close();
	});

	it("a submit during back leaves back's page at its URL", async () => {
		const { page } = await openPage("site", "/steps");
		await coldClick(page, "/contact");
		await page.waitForSelector("h1:text('Contact')");
		const send = "form:has(input[name=email]) button";
		// Why an explicit action and a first submit: the action forgets the kept page of back.
		await page.evaluate(() => {
			document.querySelector("form:has(input[name=email])")?.setAttribute("action", "/contact");
		});
		await page.click(send);
		await page.waitForSelector("#error");
		const hold = await holdPayload(page, "/steps");
		await page.evaluate(() => {
			history.back();
		});
		await hold.sent;

		const answered = page.waitForResponse(
			(response) =>
				response.request().method() === "POST" && new URL(response.url()).pathname === "/contact",
		);
		await page.click(send);
		await answered;
		hold.release();
		await settle(page);

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/steps");
		await expect(page.textContent("h1")).resolves.toBe("Step: start");

		await page.close();
	});

	it("a fetcher's reload waits for a read that starts after its action", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const hold = await holdEach(page, "/tally");
		await page.click("#tally-revalidate");
		await hold.sent(0);

		await page.click("#tally-fetch");
		await page.waitForSelector(`#tally-fetcher:text("loading ${count + 1}")`);
		hold.release(0);
		await settle(page);

		await expect(page.textContent("#tally-fetcher")).resolves.toBe(`loading ${count + 1}`);

		hold.open();
		await page.waitForSelector(`#tally-fetcher:text("idle ${count + 1}")`);

		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("a fetcher's reload that a move to a fragment cancels loads again", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const hold = await holdEach(page, "/tally");
		await page.click("#tally-revalidate");
		await hold.sent(0);
		await page.click("#tally-fetch");
		await page.waitForSelector(`#tally-fetcher:text("loading ${count + 1}")`);

		await page.click("#tally-fragment");
		await page.waitForFunction(() => location.hash === "#review");
		hold.open();

		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`, { timeout: 5000 });

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);
		await expect(page.textContent("#tally-fetcher")).resolves.toBe(`idle ${count + 1}`);

		await page.close();
	});

	it("a navigation that replaces a fetcher's reload loads the layouts fresh", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const hold = await holdEach(page, "/tally");
		await page.click("#tally-fetch");
		await hold.sent(0);

		await coldClick(page, "/tally?other");
		await hold.sent(1);
		hold.open();
		await page.waitForFunction(() => location.search === "?other");
		await settle(page);

		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("a form submit sends after an earlier one, and the page shows both", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const post = await holdPost(page, "/tally", { early: true });
		await page.click("#tally-add");
		await post.sent;

		await page.click("#tally-add");
		await settle(page);
		post.release();
		await page.waitForSelector(`#tally-page:text("Page ${count + 2}")`, { timeout: 5000 });

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 2}`);
		await expect(serverTally(page)).resolves.toMatchObject({ count: count + 2 });

		await page.close();
	});

	it("a form's 422 after a fetcher's action stays, with the fetcher's data", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const post = await holdPost(page, "/tally");
		await page.click("#tally-fetch");
		await post.sent;

		await page.click("#tally-fail");
		await settle(page);
		post.release();
		await page.waitForSelector("#tally-action:text('Invalid')");
		await page.waitForSelector(`#tally-fetcher:text("idle ${count + 1}")`);
		await settle(page);

		await expect(page.textContent("#tally-action")).resolves.toContain("Invalid");
		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("a second revalidate() replaces a quiet read on its way", async () => {
		const { page } = await openPage("site", "/tally");
		const hold = await holdEach(page, "/tally");
		await page.click("#tally-revalidate");
		await hold.sent(0);
		const { count } = await page.evaluate(async () => {
			const response = await fetch("/tally-bump", { method: "POST" });
			const body: unknown = await response.json();
			return body as { count: number };
		});

		await page.click("#tally-revalidate");
		hold.open();
		await page.waitForSelector(`#tally-page:text("Page ${count}")`, { timeout: 5000 });

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count}`);

		await page.close();
	});

	it("a page prefetched during a revalidation shows the new layout data", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await page.evaluate(async () => {
			const response = await fetch("/tally-bump", { method: "POST" });
			const body: unknown = await response.json();
			return body as { count: number };
		});
		const hold = await holdEach(page, "/tally");
		await page.click("#tally-revalidate");
		await hold.sent(0);
		const hovered = hover(page, "/tally?other");
		await hold.sent(1);
		hold.release(1);
		await hovered;
		hold.open();
		await page.waitForSelector(`#tally-layout:text("Layout ${count}")`);

		await coldClick(page, "/tally?other");
		await page.waitForFunction(() => location.search === "?other");
		await settle(page);

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count}`);

		await page.close();
	});

	it("a form's redirect to a download leaves the router able to reload", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const download = page.waitForEvent("download");
		await page.click("#tally-download");
		await download;

		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`, { timeout: 5000 });
		await page.click("#tally-fetch");
		await page.waitForSelector(`#tally-fetcher:text("idle ${count + 2}")`, { timeout: 5000 });

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 2}`);

		await page.close();
	});

	it("an effect that depends on revalidate runs once", async () => {
		const { page, requests } = await openPage("site", "/tally");

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-mount");
			await page.waitForSelector("#tally-mounted");
			await settle(page);
			await settle(page);
		});

		expect(during.filter((path) => PAYLOAD.test(path))).toHaveLength(1);

		await page.close();
	});

	it("fetcher.load reads a resource route's JSON with no navigation", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await serverTally(page);

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-load");
			await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);
		});

		expect(during).toStrictEqual(["/tally-bump"]);
		await expect(page.evaluate(() => location.pathname + location.search)).resolves.toBe("/tally");
		// Why: `load` keeps one identity, so an effect that depends on it ran once.
		await expect(page.textContent("#tally-load-runs")).resolves.toBe("1");

		await page.close();
	});

	it("a newer fetcher.load wins over an older one that answers later", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		let first = true;
		await page.route(
			(url) => url.pathname === "/tally-bump" && url.search === "",
			async (route) => {
				if (route.request().method() !== "GET" || !first) {
					await route.continue();
					return;
				}
				first = false;
				const response = await route.fetch();
				sent.resolve(undefined);
				await held.promise;
				await route.fulfill({ response }).catch(() => undefined);
			},
		);
		await page.click("#tally-load");
		await sent.promise;
		await page.waitForSelector("#tally-loaded:text('loading')");
		await page.evaluate(async () => fetch("/tally-bump", { method: "POST" }));

		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count + 1}")`);
		held.resolve(undefined);
		await settle(page);

		await expect(page.textContent("#tally-loaded")).resolves.toBe(`idle ${count + 1}`);

		await page.close();
	});

	it("a fetcher.load redirect during a navigation to another page keeps that page", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		// Why the gate: the next page's render suspends, so the fetcher's page stays on screen.
		await page.evaluate((now) => {
			const gate = Promise.withResolvers<undefined>();
			Reflect.set(globalThis, "tallyGate", {
				count: now,
				promise: gate.promise,
				open: gate.resolve,
			});
		}, count);
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		let first = true;
		await page.route(
			(url) => url.pathname === "/tally-bump" && url.search === "",
			async (route) => {
				if (route.request().method() !== "GET" || !first) {
					await route.continue();
					return;
				}
				first = false;
				sent.resolve(undefined);
				await held.promise;
				await route.fulfill({ status: 302, headers: { location: "/pricing" } });
			},
		);
		await page.click("#tally-load");
		await sent.promise;
		await coldClick(page, "/tally?other");
		await page.waitForResponse((response) => new URL(response.url()).pathname === "/tally/_ebi");
		await settle(page);

		held.resolve(undefined);
		await page.waitForSelector("#tally-loaded:text('idle')");
		await page.evaluate(() => {
			(Reflect.get(globalThis, "tallyGate") as { open: () => void }).open();
		});
		await page.waitForFunction(() => location.search === "?other");
		await settle(page);

		await expect(page.evaluate(() => location.pathname + location.search)).resolves.toBe(
			"/tally?other",
		);

		await page.close();
	});

	it("fetcher.load of an error status renders the route's boundary", async () => {
		const { page } = await openPage("site", "/tally");

		await page.click("#tally-load-missing");
		await page.waitForSelector("text=404");

		await expect(page.locator("#tally-loaded").count()).resolves.toBe(0);

		await page.close();
	});

	it("fetcher.load of a page route names EBI_FETCHER_LOAD_TARGET", async () => {
		const { page, requests } = await openPage("site", "/tally");

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-load-page");
			await page.waitForSelector("#tally-note:text('EBI_FETCHER_LOAD_TARGET')");
		});

		expect(during).toStrictEqual([]);

		await page.close();
	});

	it("useSubmit posts to the page's action, and its promise ends with the new data on screen", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await serverTally(page);

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-submit");
			await page.waitForSelector("#tally-note:text('submitted')");
		});

		expect(during).toStrictEqual(["/tally"]);
		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("useSubmit's promise waits while the new page's render suspends", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.evaluate((next) => {
			const gate = Promise.withResolvers<undefined>();
			Reflect.set(globalThis, "tallyGate", {
				count: next,
				promise: gate.promise,
				open: gate.resolve,
			});
		}, count + 1);
		const answered = page.waitForResponse(
			(response) =>
				new URL(response.url()).pathname === "/tally" && response.request().method() === "POST",
		);
		await page.click("#tally-submit");
		await (await answered).finished();
		await settle(page);

		await expect(page.textContent("#tally-note")).resolves.toBe("");

		await page.evaluate(() => {
			(Reflect.get(globalThis, "tallyGate") as { open: () => void }).open();
		});
		await page.waitForSelector("#tally-note:text('submitted')");

		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);

		await page.close();
	});

	it("useSubmit from a child's first effect posts through the router, not as a document", async () => {
		const page = await browser.newPage();
		const posts: string[] = [];
		page.on("request", (request) => {
			if (request.method() === "POST") {
				posts.push(request.resourceType());
			}
		});
		await page.goto(`${base("site")}/tally?post-on-mount`, { waitUntil: "networkidle" });
		await page.waitForFunction(() => sessionStorage.getItem("posted") === "1");
		await settle(page);

		expect(posts).toStrictEqual(["fetch"]);

		await page.close();
	});

	it("a JSON useSubmit from a child's first effect sends its POST through the router", async () => {
		const page = await browser.newPage();
		const posts: string[] = [];
		page.on("request", (request) => {
			if (request.method() === "POST") {
				posts.push(`${request.resourceType()} ${request.headers()["content-type"]}`);
			}
		});
		await page.goto(`${base("site")}/tally?json-on-mount`, { waitUntil: "networkidle" });
		await page.waitForFunction(() => sessionStorage.getItem("posted") === "1");
		await settle(page);

		expect(posts).toStrictEqual(["fetch application/json"]);

		await page.close();
	});

	it("useSubmit sends URL encoding by default: a file is its name, as a form sends it", async () => {
		const { page } = await openPage("site", "/tally");
		const sent = page.waitForRequest(
			(request) => new URL(request.url()).pathname === "/tally" && request.method() === "POST",
		);

		await page.click("#tally-submit-file");
		const request = await sent;

		expect(request.headers()["content-type"]).toMatch(/^application\/x-www-form-urlencoded/u);
		expect(Object.fromEntries(new URLSearchParams(request.postData() ?? ""))).toStrictEqual({
			note: "first\nsecond",
			file: "hello.txt",
			submit: "save",
		});

		await page.close();
	});

	it("useSubmit to a resource route keeps the encoding, line breaks, and a field named submit", async () => {
		const { page } = await openPage("site", "/tally");

		await page.click("#tally-submit-file-native");
		await page.waitForURL("**/echo/probe");
		const { body } = JSON.parse((await page.textContent("body")) ?? "") as { body: string };

		expect(Object.fromEntries(new URLSearchParams(body))).toStrictEqual({
			note: "first\r\nsecond",
			file: "hello.txt",
			submit: "save",
		});

		await page.close();
	});

	it("useSubmit with GET navigates with the fields as the search", async () => {
		const { page } = await openPage("site", "/tally");

		await page.click("#tally-submit-get");
		await page.waitForFunction(() => location.search === "?q=x");

		await expect(page.textContent("#tally-page")).resolves.toMatch(/^Page \d+$/u);

		await page.close();
	});

	it("useSubmit to a resource route posts the document, as a form does", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);

		await page.click("#tally-submit-resource");
		await page.waitForURL("**/tally-bump");

		await expect(page.textContent("body")).resolves.toBe(JSON.stringify({ count: count + 1 }));

		await page.close();
	});

	it("useSubmit with a JSON body reaches the action, and the page and its layouts load again", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await serverTally(page);

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-submit-json");
			await page.waitForSelector("#tally-note:text('json')");
		});

		expect(during).toStrictEqual(["/tally"]);
		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 2}`);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 2}`);
		await expect(page.textContent("#tally-action")).resolves.toBe(`{"added":${count + 2}}`);

		await page.close();
	});

	it("useSubmit with a JSON body to a resource route names EBI_SUBMIT_UNSUPPORTED and sends nothing", async () => {
		const { page, requests } = await openPage("site", "/tally");

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-submit-json-resource");
			await page.waitForSelector("#tally-note:text('EBI_SUBMIT_UNSUPPORTED')");
		});

		expect(during).toStrictEqual([]);

		await page.close();
	});

	it("a loaded fetcher loads again after a form's action", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);

		await page.click("#tally-add");

		await expect
			.poll(async () => page.textContent("#tally-loaded"), { timeout: 5000 })
			.toBe(`idle ${count + 1}`);

		await page.close();
	});

	it("a loaded fetcher loads again after revalidate()", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);
		await page.evaluate(async () => fetch("/tally-bump", { method: "POST" }));

		await page.click("#tally-revalidate");

		await expect
			.poll(async () => page.textContent("#tally-loaded"), { timeout: 5000 })
			.toBe(`idle ${count + 1}`);

		await page.close();
	});

	it("a loaded fetcher loads again after a fetcher's action redirects", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);

		await page.click("#tally-fetch-done");
		await page.waitForFunction(() => location.hash === "#done");

		await expect
			.poll(async () => page.textContent("#tally-loaded"), { timeout: 5000 })
			.toBe(`idle ${count + 1}`);
		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);

		await page.close();
	});

	it("a POST to another page does not load the fetchers of the page that it leaves", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-submit-contact");
			await page.waitForFunction(() => location.pathname === "/contact");
			await settle(page);
		});

		// Why not the assets: the next page's chunk can load.
		expect(during.filter((path) => !path.startsWith("/assets/"))).toStrictEqual(["/contact"]);

		await page.close();
	});

	it("a fetcher's error from a revalidation stays after the page commits", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);
		await page.route(
			(url) => url.pathname === "/tally-bump",
			async (route) => route.fulfill({ status: 404, body: "gone" }),
		);
		const hold = await holdPayload(page, "/tally");

		await page.click("#tally-revalidate");
		await hold.sent;
		await settle(page);
		hold.release();
		await page.waitForSelector("text=404");
		await settle(page);

		await expect(page.locator("text=404").count()).resolves.toBe(1);
		await expect(page.locator("#tally-loaded").count()).resolves.toBe(0);

		await page.close();
	});

	it("revalidate() stays loading until a loaded fetcher's reload ends", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);
		await page.evaluate(async () => fetch("/tally-bump", { method: "POST" }));
		const held = Promise.withResolvers<undefined>();
		await page.route(
			(url) => url.pathname === "/tally-bump",
			async (route) => {
				const response = await route.fetch();
				await held.promise;
				await route.fulfill({ response }).catch(() => undefined);
			},
		);

		await page.click("#tally-revalidate");
		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`);
		await settle(page);

		await expect(page.textContent("#tally-revalidator")).resolves.toBe("loading");
		await expect(page.textContent("#tally-loaded")).resolves.toBe(`loading ${count}`);

		held.resolve(undefined);
		await page.waitForSelector(`#tally-loaded:text("idle ${count + 1}")`);

		await expect(page.textContent("#tally-revalidator")).resolves.toBe("idle");

		await page.close();
	});

	it("an action reloads the data of the page's layouts too, in its one request", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await serverTally(page);

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-add");
			await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`);
		});

		expect(during).toStrictEqual(["/tally"]);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("an action's 4xx from data() does not run the layout's loader", async () => {
		const { page } = await openPage("site", "/tally");
		const before = await serverTally(page);

		await page.click("#tally-fail");
		await page.waitForSelector("#tally-action:text('Invalid')");

		await expect(serverTally(page)).resolves.toStrictEqual(before);

		await page.close();
	});

	it("a fetcher's action reloads the page, and the fetcher is loading until it shows", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const hold = await holdPayload(page, "/tally");

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-fetch");
			await hold.sent;
			await page.waitForSelector(`#tally-fetcher:text("loading ${count + 1}")`);
			hold.release();
			await page.waitForSelector(`#tally-fetcher:text("idle ${count + 1}")`);
		});

		expect(during).toHaveLength(2);
		expect(during[0]).toBe("/tally");
		expect(during[1]).toMatch(PAYLOAD);
		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("a fetcher's action reloads a loaded fetcher beside the page's read, once", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);
		const hold = await holdPayload(page, "/tally");
		const start = requests.length;

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-fetch");
			await hold.sent;

			// Why while the read is held: the fetcher's GET must not wait for the page's commit.
			await expect
				.poll(() => requests.slice(start).includes("/tally-bump"), { timeout: 3000 })
				.toBe(true);

			hold.release();
			await page.waitForSelector(`#tally-loaded:text("idle ${count + 1}")`);
			await settle(page);
		});

		expect(during.filter((path) => path === "/tally-bump")).toHaveLength(1);
		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);

		await page.close();
	});

	it("a canceled read's early fetcher GETs do not show at a later commit", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);
		const hold = await holdPayload(page, "/tally");
		await page.click("#tally-fetch-done");
		await hold.sent;
		// Why a fragment: it cancels the redirect's read, which then never commits.
		await page.click("#tally-fragment");
		hold.release();
		await settle(page);
		await page.evaluate(async () => fetch("/tally-bump", { method: "POST" }));
		await page.evaluate(() => {
			const again = document.createElement("a");
			again.id = "tally-again";
			again.href = "/tally";
			again.textContent = "Again";
			document.body.append(again);
		});

		await page.click("#tally-again");
		await page.waitForSelector(`#tally-page:text("Page ${count + 2}")`);
		await settle(page);

		await expect(page.textContent("#tally-loaded")).resolves.toBe(`idle ${count + 2}`);

		await page.close();
	});

	it("a mutation during another mutation's read drops that read's early fetcher GETs", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);
		// Why two gates: the redirect's read and the second mutation's read are released apart.
		const gates = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()];
		const sent = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()];
		let reads = 0;
		await page.route(
			(url) => url.pathname === "/tally/_ebi",
			async (route) => {
				const at = Math.min(reads, 1);
				reads += 1;
				const response = await route.fetch();
				sent[at]?.resolve(undefined);
				await gates[at]?.promise;
				await route.fulfill({ response }).catch(() => undefined);
			},
		);
		await page.click("#tally-fetch-done");
		await sent[0]?.promise;
		await page.click("#tally-fetch");
		await page.waitForSelector(`#tally-fetcher:text("loading ${count + 2}")`);

		gates[0]?.resolve(undefined);
		await settle(page);

		await expect(page.textContent("#tally-loaded")).resolves.toBe(`idle ${count + 2}`);

		gates[1]?.resolve(undefined);
		await page.close();
	});

	it("a newer fetcher.load during a mutation's read is not rolled back by its early GET", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count}")`);
		const hold = await holdPayload(page, "/tally");
		await page.click("#tally-fetch");
		await hold.sent;
		await page.evaluate(async () => fetch("/tally-bump", { method: "POST" }));

		await page.click("#tally-load");
		await page.waitForSelector(`#tally-loaded:text("idle ${count + 2}")`);
		hold.release();
		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`);
		await settle(page);

		await expect(page.textContent("#tally-loaded")).resolves.toBe(`idle ${count + 2}`);

		await page.close();
	});

	it("a fetcher reloaded beside a mutation's read sees a cookie that the page's loader sets on its next load", async () => {
		const { page } = await openPage("site", "/view-version");
		await page.click("#vv-load");
		await page.waitForFunction(() =>
			/^idle \d+$/u.test(document.querySelector("#vv-loaded")?.textContent ?? ""),
		);
		const before = Number((await page.textContent("#vv-loaded"))?.split(" ")[1]);

		await page.click("#vv-act");
		await page.waitForSelector(`#vv-page:text("Page ${before + 1}")`);
		await settle(page);

		// Why the old value: as in React Router, the fetcher's GET goes out beside the page's read,
		// before the browser has the cookie that the read sets.
		await expect(page.textContent("#vv-loaded")).resolves.toBe(`idle ${before}`);

		await page.click("#vv-load");

		await expect
			.poll(async () => page.textContent("#vv-loaded"), { timeout: 3000 })
			.toBe(`idle ${before + 1}`);

		await page.close();
	});

	it("a fetcher's action with a bare 2xx reloads the page", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);

		await page.click("#tally-fetch-raw");

		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`);

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("useRevalidator reloads the page and its layouts in one request, loading until it ends", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await page.evaluate(async () => {
			const response = await fetch("/tally-bump", { method: "POST" });
			const body: unknown = await response.json();
			return body as { count: number };
		});
		const hold = await holdPayload(page, "/tally");

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-revalidate");
			await hold.sent;
			await page.waitForSelector("#tally-revalidator:text('loading')");
			hold.release();
			await page.waitForSelector(`#tally-page:text("Page ${count}")`);
		});

		expect(during).toHaveLength(1);
		expect(during[0]).toMatch(PAYLOAD);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count}`);
		await expect(page.textContent("#tally-revalidator")).resolves.toBe("idle");

		await page.close();
	});

	it("a revalidation that answers after a form's action does not roll the page back", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const hold = await holdPayload(page, "/tally");
		await page.click("#tally-revalidate");
		await hold.sent;

		await page.click("#tally-add");
		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`);
		hold.release();
		await settle(page);

		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);
		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);
		await expect(page.textContent("#tally-revalidator")).resolves.toBe("idle");

		await page.close();
	});

	it("revalidate() while a navigation loads does nothing, and the navigation wins", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const hold = await holdPayload(page, "/contact");
		await coldClick(page, "/contact");
		await hold.sent;

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-revalidate");
			await settle(page);
		});
		hold.release();
		await page.waitForSelector("h1:text('Contact')");

		expect(during).toStrictEqual([]);
		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/contact");

		await page.close();
	});

	it("a fetcher's reload that fails after the visitor left does not go back to the action", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const hold = await holdPayload(page, "/tally", { status: 401 });
		await page.click("#tally-fetch");
		await hold.sent;
		await coldClick(page, "/contact");
		await page.waitForSelector("h1:text('Contact')");

		const during = await requestsDuring(requests, async () => {
			hold.release();
			await settle(page);
		});

		expect(during).toStrictEqual([]);
		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/contact");

		await page.close();
	});

	it("a form that posts to another page shows that page with its layouts, at its URL", async () => {
		const { page } = await openPage("site", "/contact");
		await page.evaluate(() => {
			const form = document.createElement("form");
			form.method = "post";
			form.action = "/tally";
			const button = document.createElement("button");
			button.id = "post-tally";
			form.append(button);
			document.body.prepend(form);
		});
		const { count } = await serverTally(page);

		await page.click("#post-tally");
		await page.waitForSelector(`#tally-layout:text("Layout ${count + 1}")`);

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/tally");
		await expect(page.textContent("#tally-action")).resolves.toBe(`{"added":${count + 1}}`);

		await page.close();
	});

	it("an action's redirect loads the target's layouts again too", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);

		await page.click("#tally-next");
		await page.waitForFunction(() => location.search === "?next");
		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`);

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("an action's status, header, and cookie win over its layout's", async () => {
		const { page } = await openPage("site", "/tally");

		const answer = await page.evaluate(async () => {
			const body = new FormData();
			body.append("headers", "1");
			const response = await fetch("/tally", {
				method: "POST",
				body,
				headers: { "x-ebi": "action" },
			});
			return { status: response.status, header: response.headers.get("x-tally") };
		});
		const cookies = await page.context().cookies(base("site"));

		expect(answer).toStrictEqual({ status: 201, header: "action" });
		expect(cookies.find(({ name }) => name === "tally-who")?.value).toBe("action");

		await page.close();
	});

	it("a layout reads the cookie that the action set, in the action's answer", async () => {
		const { page, requests } = await openPage("site", "/tally");

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-dark");
			await page.waitForSelector("#tally-theme:text('dark')");
		});

		expect(during).toStrictEqual(["/tally"]);

		await page.close();
	});

	it("a page prefetched before a revalidation shows the new layout data", async () => {
		const { page } = await openPage("site", "/tally");
		await hover(page, "/tally?other");
		const { count } = await page.evaluate(async () => {
			const response = await fetch("/tally-bump", { method: "POST" });
			const body: unknown = await response.json();
			return body as { count: number };
		});
		await page.click("#tally-revalidate");
		await page.waitForSelector(`#tally-layout:text("Layout ${count}")`);

		await coldClick(page, "/tally?other");
		await page.waitForFunction(() => location.search === "?other");
		await settle(page);

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count}`);

		await page.close();
	});

	it("an older form answer does not drop a newer form's 422", async () => {
		const { page } = await openPage("site", "/tally");
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		let first = true;
		await page.route(
			(url) => url.pathname === "/tally",
			async (route) => {
				if (route.request().method() !== "POST" || !first) {
					await route.continue();
					return;
				}
				first = false;
				const response = await route.fetch();
				sent.resolve(undefined);
				await held.promise;
				await route.fulfill({ response }).catch(() => undefined);
			},
		);
		await page.click("#tally-add");
		await sent.promise;
		await page.click("#tally-fail");
		await settle(page);

		held.resolve(undefined);
		await page.waitForSelector("#tally-action:text('Invalid')");
		await settle(page);

		await expect(page.textContent("#tally-action")).resolves.toContain("Invalid");

		await page.close();
	});

	it("a form submit wins over a navigation on its way", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const hold = await holdPayload(page, "/contact");
		await coldClick(page, "/contact");
		await hold.sent;

		await page.click("#tally-add");
		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`);
		hold.release();
		await settle(page);

		await expect(page.evaluate(() => location.pathname)).resolves.toBe("/tally");
		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);

		await page.close();
	});

	it("revalidate() after a move to a fragment loads the page", async () => {
		const { page } = await openPage("site", "/tally");
		await page.click("#tally-fragment");
		await page.waitForFunction(() => location.hash === "#review");
		const { count } = await page.evaluate(async () => {
			const response = await fetch("/tally-bump", { method: "POST" });
			const body: unknown = await response.json();
			return body as { count: number };
		});

		await page.click("#tally-revalidate");
		await page.waitForSelector(`#tally-page:text("Page ${count}")`, { timeout: 5000 });

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count}`);

		await page.close();
	});

	it("revalidate() on the old page while the next page's render suspends makes no request", async () => {
		const { page, requests } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.evaluate((now) => {
			const gate = Promise.withResolvers<undefined>();
			Reflect.set(globalThis, "tallyGate", {
				count: now,
				promise: gate.promise,
				open: gate.resolve,
			});
		}, count);
		await coldClick(page, "/tally?other");
		await page.waitForResponse((response) => new URL(response.url()).pathname === "/tally/_ebi");
		await settle(page);

		const during = await requestsDuring(requests, async () => {
			await page.click("#tally-revalidate");
			await settle(page);
		});
		await page.evaluate(() => {
			(Reflect.get(globalThis, "tallyGate") as { open: () => void }).open();
		});
		await page.waitForFunction(() => location.search === "?other");

		expect(during).toStrictEqual([]);

		await page.close();
	});

	it("a fetcher's redirect to a fragment of the page loads the page again", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);

		await page.click("#tally-fetch-done");
		await page.waitForFunction(() => location.hash === "#done");

		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`, { timeout: 5000 });

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);

		await page.close();
	});

	it("a PPR fill that answers after a revalidation does not replace the newer data", async () => {
		const { page } = await openPage("site", "/about");
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		let calls = 0;
		await page.route(
			(url) => url.pathname === "/tally-shell/_ebi",
			async (route) => {
				calls += 1;
				const first = calls === 1;
				const response = await route.fetch({
					headers: { ...route.request().headers(), "x-region": first ? "old" : "fresh" },
				});
				if (first) {
					sent.resolve(undefined);
					await held.promise;
				}
				await route.fulfill({ response }).catch(() => undefined);
			},
		);
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/tally-shell";
			link.textContent = "Shell";
			document.body.prepend(link);
		});
		await coldClick(page, "/tally-shell");
		await sent.promise;
		await page.waitForSelector("#shell-region:text('Loading region')");

		await page.click("#tally-revalidate");
		await page.waitForSelector("#shell-region:text('Region fresh')");
		held.resolve(undefined);
		await settle(page);

		await expect(page.textContent("#shell-region")).resolves.toBe("Region fresh");

		await page.close();
	});

	it("a fetcher stays loading until the page with the new data commits", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		await page.evaluate((next) => {
			const gate = Promise.withResolvers<undefined>();
			Reflect.set(globalThis, "tallyGate", {
				count: next,
				promise: gate.promise,
				open: gate.resolve,
			});
		}, count + 1);
		const reloaded = page.waitForResponse((response) =>
			PAYLOAD.test(new URL(response.url()).pathname + new URL(response.url()).search),
		);

		await page.click("#tally-fetch");
		await reloaded;
		await settle(page);

		await expect(page.textContent("#tally-fetcher")).resolves.toBe(`loading ${count + 1}`);
		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count}`);

		await page.evaluate(() => {
			(Reflect.get(globalThis, "tallyGate") as { open: () => void }).open();
		});
		await page.waitForSelector(`#tally-fetcher:text("idle ${count + 1}")`);

		await expect(page.textContent("#tally-page")).resolves.toBe(`Page ${count + 1}`);

		await page.close();
	});

	it("a hover on a link to an intent: false route prefetches nothing; the click loads the page", async () => {
		const { page, requests } = await openPage("site", "/about");
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/quiet";
			link.textContent = "Quiet";
			document.body.prepend(link);
		});

		const hovered = await requestsDuring(requests, async () => {
			await hover(page, "/quiet");
		});
		const clicked = await requestsDuring(requests, async () => {
			await page.click('a[href="/quiet"]');
			await page.waitForSelector("#quiet");
		});

		expect(hovered).toStrictEqual([]);
		// Why the whole list: a failed payload falls back to a document load, which shows the same page.
		expect(clicked).toHaveLength(1);
		expect(clicked[0]).toMatch(PAYLOAD);
		await expect(page.textContent("#quiet")).resolves.toBe("Quiet quiet");

		await page.close();
	});

	it("a fetcher's successful action that a newer submit replaced still reloads the page", async () => {
		const { page } = await openPage("site", "/tally");
		const { count } = await serverTally(page);
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		let first = true;
		await page.route(
			(url) => url.pathname === "/tally",
			async (route) => {
				if (route.request().method() !== "POST" || !first) {
					await route.continue();
					return;
				}
				first = false;
				const response = await route.fetch();
				sent.resolve(undefined);
				await held.promise;
				await route.fulfill({ response }).catch(() => undefined);
			},
		);
		await page.click("#tally-fetch");
		await sent.promise;
		await page.click("#tally-fetch-fail");
		await page.waitForSelector("#tally-fetcher-error:text('Invalid')");

		held.resolve(undefined);
		await page.waitForSelector(`#tally-page:text("Page ${count + 1}")`, { timeout: 5000 });

		await expect(page.textContent("#tally-layout")).resolves.toBe(`Layout ${count + 1}`);
		await expect(page.textContent("#tally-fetcher-error")).resolves.toBe("Invalid");

		await page.close();
	});

	it("a hover on an intent: false link replaces the prefetch of another page", async () => {
		const { page, requests } = await openPage("site", "/about");
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/quiet";
			link.textContent = "Quiet";
			document.body.prepend(link);
		});
		await hover(page, "/contact");
		await hover(page, "/quiet");
		await page.context().addCookies([{ name: "subscribed", value: "1", url: base("site") }]);

		const clicked = await requestsDuring(requests, async () => {
			await coldClick(page, "/contact");
			await page.waitForSelector("#subscribed");
		});

		expect(clicked.filter((path) => PAYLOAD.test(path))).toHaveLength(1);
		await expect(page.textContent("#subscribed")).resolves.toBe("subscribed");

		await page.close();
	});

	it("a revalidation of a client page whose layout id is its key keeps the page", async () => {
		const { page } = await openPage("site", "/collision");
		await page.fill("#collision-draft", "kept");

		await page.click("#collision-revalidate");
		await page.waitForSelector("#collision-state:text('idle')");
		await settle(page);

		await expect(page.locator(".collision-layout").count()).resolves.toBe(1);
		await expect(page.inputValue("#collision-draft")).resolves.toBe("kept");

		await page.close();
	});

	it("a link that loses its href during the intent dwell prefetches nothing and throws nothing", async () => {
		const { page, requests } = await openPage("site", "/about");
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));

		const during = await requestsDuring(requests, async () => {
			await page.evaluate(async () => {
				const link = document.querySelector<HTMLAnchorElement>('a[href="/contact"]');
				link?.focus();
				link?.removeAttribute("href");
				await new Promise((resolve) => {
					setTimeout(resolve, 100);
				});
			});
		});

		expect(during).toStrictEqual([]);
		expect(errors).toStrictEqual([]);

		await page.close();
	});

	it("back after a reload restores the offset of the page before it", async () => {
		const { page } = await openPage("site", "/pricing");
		await page.evaluate(() => {
			globalThis.scrollTo(0, 1000);
		});
		await coldClick(page, "/about");
		await page.waitForSelector("h1:text('About')");
		await page.reload({ waitUntil: "networkidle" });
		await page.goBack();
		await page.waitForSelector("h1:text('Pricing')");
		await page.waitForFunction(() => globalThis.scrollY === 1000);

		await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(1000);

		await page.close();
	});

	it("back to an entry that an earlier ebi wrote, with no index, shows its page", async () => {
		const { page } = await openPage("site", "/about");
		await page.evaluate(() => {
			history.replaceState({ ebi: Reflect.get(history.state as object, "ebi") }, "");
		});
		await coldClick(page, "/pricing");
		await page.waitForSelector("h1:text('Pricing')");
		await page.goBack();

		await page.waitForSelector("h1:text('About')");

		expect(new URL(page.url()).pathname).toBe("/about");

		await page.close();
	});

	it("back to a page that the router must fetch again restores its offset", async () => {
		const { page, requests } = await openPage("site", "/pricing");
		await page.evaluate(() => {
			globalThis.scrollTo(0, 1000);
		});
		await coldClick(page, "/contact");
		await page.fill("input[name=email]", "a@example.com");
		await page.click("button[type=submit]");
		await page.waitForSelector("h1:text('Thanks')");
		await page.goBack();
		await page.waitForSelector("h1:text('Contact')");
		// Why: the action forgot each kept page, so back to the pricing page fetches it.
		const during = await requestsDuring(requests, async () => {
			await page.goBack();
			await page.waitForSelector("#region:text('Prices for')");
		});

		expect(during.toSorted()).toStrictEqual([
			expect.stringMatching(/^\/assets\/ebi\/[\da-f]{16}\/pricing~40~2Fpricing\.rsc$/u),
			"/pricing/_ebi?_ebi_key=pricing%40%2Fpricing",
		]);
		await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(1000);

		await page.close();
	});

	it("a link to a fragment of another page opens the page at the fragment's element", async () => {
		const { page } = await openPage("site", "/");
		await page.evaluate(() => {
			document.body.insertAdjacentHTML("beforeend", '<a href="/pricing#plans">Plans</a>');
		});
		await coldClick(page, "/pricing#plans");
		await page.waitForSelector("h1:text('Pricing')");

		const { top, scrollY } = await page.evaluate(() => ({
			top: document.querySelector("#plans")?.getBoundingClientRect().top,
			scrollY: globalThis.scrollY,
		}));

		expect(scrollY).toBeGreaterThan(0);
		expect(top).toBeCloseTo(0, 0);

		await page.close();
	});

	it("a link to a fragment in a partial prerender's hole scrolls to it once the hole fills", async () => {
		const { page } = await openPage("site", "/");
		await page.setExtraHTTPHeaders({ "x-hole-delay": "300" });
		await page.evaluate(() => {
			document.body.insertAdjacentHTML("beforeend", '<a href="/pricing#region-end">End</a>');
		});
		await coldClick(page, "/pricing#region-end");
		await page.waitForSelector("#region-end");
		// Why in view and not at the top: the element ends the page, so the page cannot scroll it higher.
		await page.waitForFunction(() => {
			const top = document.querySelector("#region-end")?.getBoundingClientRect().top ?? -1;
			return top >= 0 && top < globalThis.innerHeight;
		});

		await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBeGreaterThan(2000);

		await page.close();
	});

	it("back and forward over fragments restore the offset of each visit, also to one fragment twice", async () => {
		const { page } = await openPage("site", "/about");
		await coldClick(page, "/pricing");
		await page.waitForSelector("h1:text('Pricing')");
		await page.evaluate(() => {
			document.body.insertAdjacentHTML(
				"beforeend",
				'<a href="#plans" id="to-plans">Plans</a><a href="#region" id="to-region">Region</a>',
			);
			globalThis.scrollTo(0, 100);
		});
		const visit = async (link: string, offset: number): Promise<void> => {
			await page.evaluate((selector) => {
				document.querySelector<HTMLAnchorElement>(selector)?.click();
			}, link);
			await page.waitForFunction((hash) => location.hash === hash, link.replace("to-", ""));
			await page.evaluate((y) => {
				globalThis.scrollTo(0, y);
			}, offset);
		};
		await visit("#to-plans", 600);
		await visit("#to-region", 1200);
		await visit("#to-plans", 1800);
		const back = async (): Promise<number> => {
			await page.goBack();
			await page.waitForLoadState("networkidle");
			return page.evaluate(() => globalThis.scrollY);
		};

		await expect(back()).resolves.toBe(1200);
		await expect(back()).resolves.toBe(600);
		await expect(back()).resolves.toBe(100);

		await page.goForward();

		await expect(page.evaluate(() => globalThis.scrollY)).resolves.toBe(600);

		await page.close();
	});

	it("a navigation payload keeps the page's trailing slash and its raw search", async () => {
		const { page, requests } = await openPage("site", "/");
		await page.evaluate(() => {
			const anchor = document.createElement("a");
			anchor.href = "/tags/x/?q=why?&flag&s=a~b";
			anchor.textContent = "Slash";
			document.body.prepend(anchor);
		});
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/tags/x/?q=why?&flag&s=a~b");
			await page.waitForSelector("h1:text('Tag x')");
		});

		// One payload with the page's segment, so no document load, and the search as it was.
		expect(during).toStrictEqual([
			expect.stringMatching(
				/^\/tags\/x\/\/_ebi\?q=why\?&flag&s=a~b&_ebi_key=tag%40%2Ftags%2Fx%2F[^&]+$/u,
			),
		]);

		await page.close();
	});

	it("a cookie scoped to a path above the page reaches a client navigation", async () => {
		const { page, requests } = await openPage("site", "/");
		await page
			.context()
			// Why a domain and a path: with `url`, Playwright gives the cookie the path `/`.
			.addCookies([
				{
					name: "reset",
					value: "1",
					domain: new URL(base("site")).hostname,
					path: "/password",
				},
			]);
		await page.evaluate(() => {
			const anchor = document.createElement("a");
			anchor.href = "/password/reset";
			anchor.textContent = "Reset";
			document.body.prepend(anchor);
		});
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/password/reset");
			await page.waitForSelector("#reset");
		});

		expect({
			text: await page.textContent("#reset"),
			during,
		}).toStrictEqual({
			text: "scoped cookie",
			during: ["/password/reset/_ebi?_ebi_key=password-reset%40%2Fpassword%2Freset"],
		});

		await page.context().clearCookies();
		await page.close();
	});

	it("a cookie with no Path from a redirect gets the same scope on a click as on a document load", async () => {
		const scope = async (
			visit: (page: Page) => Promise<void>,
		): Promise<{ text: string | null; path?: string; payload: boolean }> => {
			const { page, requests } = await openPage("site", "/");
			await page.evaluate(() => {
				const anchor = document.createElement("a");
				anchor.href = "/password/forgot";
				anchor.textContent = "Forgot";
				document.body.prepend(anchor);
			});
			const during = await requestsDuring(requests, async () => {
				await visit(page);
				await page.waitForSelector("#reset");
			});
			const text = await page.textContent("#reset");
			const cookie = (await page.context().cookies()).find(({ name }) => name === "reset");
			await page.context().clearCookies();
			await page.close();
			return {
				text,
				...(cookie != null && { path: cookie.path }),
				payload: during.some((path) => path.startsWith("/password/forgot/_ebi?")),
			};
		};

		// The browser scopes `reset=1` to `/password` on the document, so `/password/reset` gets it.
		expect({
			document: await scope(async (page) => {
				await page.goto(`${base("site")}/password/forgot`);
			}),
			navigation: await scope(async (page) => {
				await coldClick(page, "/password/forgot");
			}),
		}).toStrictEqual({
			document: { text: "scoped cookie", path: "/password", payload: false },
			navigation: { text: "scoped cookie", path: "/password", payload: true },
		});
	});

	it("a payload gives the page's path only to a cookie that takes the default, and loads the document when no Path can hold it", async () => {
		const forgot = await fetch(`${base("site")}/password/forgot/_ebi`, {
			headers: tabBuild("site"),
		});
		// A `;` ends a `Path` attribute, so the router must load the document of this page.
		const semicolon = await (
			await fetch(`${base("site")}/files/a;b/c/_ebi`, { headers: tabBuild("site") })
		).text();

		expect({
			cookies: forgot.headers.getSetCookie(),
			reload: semicolon.includes("/files/a;b/c") && semicolon.includes('"reload":true'),
			rendered: semicolon.includes("files "),
		}).toStrictEqual({
			cookies: [
				"reset=1; Path=/password",
				"relative=1; Path=relative; Path=/password",
				"__Host-id=1; Secure",
				"own=1; Path=/",
			],
			reload: true,
			rendered: false,
		});
	});

	it("a page URL with the reserved search param gets a 400, and a resource or a 404 does not", async () => {
		const status = async (path: string): Promise<number> =>
			(await fetch(`${base("site")}${path}?_ebi_key=x`)).status;
		const response = await fetch(`${base("site")}/contact?_ebi_key=x`);

		await expect(response.text()).resolves.toMatch(/^EBI_SEARCH_RESERVED/u);
		expect({
			page: response.status,
			resource: await status("/echo/ada"),
			missing: await status("/no-such-page"),
		}).toStrictEqual({ page: 400, resource: 203, missing: 404 });
	});

	it("a link to a payload URL loads the document, also when a splat matches it", async () => {
		const { page, requests } = await openPage("site", "/");
		await page.evaluate(() => {
			const anchor = globalThis.document.createElement("a");
			anchor.href = "/files/_ebi";
			anchor.textContent = "Payload";
			globalThis.document.body.prepend(anchor);
		});
		// Why the request and not the URL: the document is Flight, so the browser may download it.
		const [document] = await Promise.all([
			page.waitForRequest((request) => new URL(request.url()).pathname.startsWith("/files")),
			coldClick(page, "/files/_ebi"),
		]);

		expect({
			path: new URL(document.url()).pathname,
			document: document.isNavigationRequest(),
			payloads: requests.filter((path) => path.startsWith("/files/_ebi/")),
		}).toStrictEqual({ path: "/files/_ebi", document: true, payloads: [] });

		await page.close();
	});

	it("back after an action fetches the page again and shows the new data", async () => {
		const { page, requests } = await openPage("site", "/");
		await coldClick(page, "/contact");
		await page.waitForSelector("#subscribed:text('not subscribed')");
		await page.fill("input[name=email]", "a@example.com");
		await page.click("button[type=submit]");
		await page.waitForSelector("h1:text('Thanks')");
		const during = await requestsDuring(requests, async () => {
			await page.goBack();
			await page.waitForSelector("#subscribed:text-is('subscribed')");
		});

		expect(during).toStrictEqual(["/contact/_ebi?_ebi_key=contact%40%2Fcontact"]);

		await page.close();
	});

	it("back to a page that showed an action's error loads it with no action data, as in React Router", async () => {
		const { page } = await openPage("site", "/contact");
		await page.click("button[type=submit]");
		await page.waitForSelector("#error");
		await coldClick(page, "/about");
		await page.waitForSelector("h1:text('About')");
		await page.goBack();
		await page.waitForSelector("h1:text('Contact')");
		await page.waitForSelector("#subscribed");

		await expect(page.locator("#error").count()).resolves.toBe(0);

		await page.close();
	});

	it("back to a page that showed an action's error loads it again after back ended a navigation that waited to render", async () => {
		const { page } = await openPage("site", "/contact");
		await page.click("button[type=submit]");
		await page.waitForSelector("#error");
		// Why the hold: the next page's render suspends, so the navigation has its entry but no page.
		await page.evaluate(() => {
			const { promise, resolve } = Promise.withResolvers<null>();
			Reflect.set(globalThis, "ebiHold", promise);
			Reflect.set(globalThis, "ebiRelease", () => {
				Reflect.deleteProperty(globalThis, "ebiHold");
				resolve(null);
			});
			document
				.querySelector<HTMLAnchorElement>('a[href="/about"]')
				?.setAttribute("href", "/contact?again");
		});
		await coldClick(page, "/contact?again");
		await page.waitForFunction(() => location.search === "?again");
		// Why the wait: a page that did not hold commits here, with no action data.
		await page.waitForTimeout(300);
		const heldError = await page.locator("#error").count();
		await page.goBack();
		await page.waitForFunction(() => location.search === "");
		await page.evaluate(() => {
			(Reflect.get(globalThis, "ebiRelease") as () => void)();
		});
		await coldClick(page, "/pricing");
		await page.waitForSelector("h1:text('Pricing')");
		await page.goBack();
		await page.waitForSelector("h1:text('Contact')");
		await page.waitForSelector("#subscribed");
		await page.waitForLoadState("networkidle");

		// Why the first count: the action's page stayed on screen while the next page waited.
		expect(heldError).toBe(1);
		await expect(page.locator("#error").count()).resolves.toBe(0);

		await page.close();
	});

	it("a loader redirect to its own URL keeps the entry of the page before it", async () => {
		const { page } = await openPage("site", "/");
		await coldClick(page, "/about");
		await page.waitForSelector("h1:text('About')");
		await page.context().addCookies([{ name: "again", value: "1", url: base("site") }]);
		await page.evaluate(() => {
			document
				.querySelector<HTMLAnchorElement>('a[href="/pricing"]')
				?.setAttribute("href", "/again");
		});
		await coldClick(page, "/again");
		await page.waitForSelector("h1:text('Again')");
		await page.goBack();

		await page.waitForSelector("h1:text('About')");

		expect(new URL(page.url()).pathname).toBe("/about");

		await page.close();
	});

	it("forward before a back's read answers keeps the page on screen", async () => {
		const { page } = await openPage("site", "/contact");
		await page.click("button[type=submit]");
		await page.waitForSelector("#error");
		await coldClick(page, "/about");
		await page.waitForSelector("h1:text('About')");
		const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		const isRead = (url: URL): boolean => url.pathname === "/contact/_ebi";
		await page.route(isRead, async (route) => {
			sent.resolve(undefined);
			await held;
			await route.continue().catch(() => undefined);
		});
		// Why both events: the fix aborts the read, and the bug lets it finish.
		const ended = Promise.race(
			["requestfinished", "requestfailed"].map(async (event) =>
				page.waitForEvent(event as "requestfinished", (request) => isRead(new URL(request.url()))),
			),
		);
		await page.goBack();
		await sent.promise;
		await page.goForward();
		await page.waitForURL("**/about");
		release(undefined);
		await ended;
		// Why the wait: on the bug, the late Contact page renders after its body arrives.
		await page.waitForLoadState("networkidle");
		await page.waitForTimeout(300);

		await expect(page.textContent("h1")).resolves.toBe("About");
		expect(new URL(page.url()).pathname).toBe("/about");

		await page.close();
	});

	it("a form with JavaScript submits in place, then follows the redirect", async () => {
		const { page, requests } = await openPage("site", "/contact");
		await page.fill("input[name=email]", "nobody");
		await page.click("button[type=submit]");
		await page.waitForSelector("#error");
		await page.fill("input[name=email]", "a@example.com");
		await page.click("button[type=submit]");
		await page.waitForSelector("h1:text('Thanks')");

		expect(new URL(page.url()).pathname).toBe("/thanks");
		// One document load: each submit went through the router.
		expect(requests.filter((path) => path === "/contact")).toHaveLength(3);

		await page.close();
	});

	it("an action that redirects to the same path with a new query renders the loader's new data", async () => {
		const { page } = await openPage("site", "/steps");
		await page.waitForSelector("#step:text('Step: start')");
		await page.click("button[type=submit]");
		await page.waitForSelector("#step:text('Step: done')", { timeout: 5000 });

		expect(new URL(page.url()).search).toBe("?step=done");

		await page.close();
	});

	it("an action that answers after the visitor left the page changes nothing", async () => {
		// The invalid email answers with the form's segments, and the valid one with a redirect.
		for (const email of ["nobody", "a@example.com"]) {
			const { page } = await openPage("site", "/contact");
			let release = (): void => undefined;
			const released = new Promise<void>((resolve) => {
				release = resolve;
			});
			await page.route("**/contact", async (route) => {
				if (route.request().method() === "POST") {
					await released;
				}
				await route.fallback();
			});
			await page.fill("input[name=email]", email);
			const posted = page.waitForResponse((response) => response.request().method() === "POST");
			await page.click("button[type=submit]");
			await page.click('a[href="/about"]');
			await page.waitForSelector("h1:text('About')");
			release();
			await (await posted).finished();
			// Why two frames: the router commits an action's answer in a transition.
			await page.evaluate(
				async () =>
					new Promise((resolve) => {
						requestAnimationFrame(() => {
							requestAnimationFrame(resolve);
						});
					}),
			);

			expect(new URL(page.url()).pathname).toBe("/about");
			await expect(page.locator("h1").textContent()).resolves.toBe("About");
			await expect(page.locator("#error").count()).resolves.toBe(0);

			await page.close();
		}
	});
});

describe("app", () => {
	it("the client's route table holds no `prefetch` body or query code, and each `prefetch` is its own chunk", () => {
		const assets = join(fixturesDirectory, "app", "build", "client", "assets");
		const read = (file: string): string => readFileSync(join(assets, file), "utf8");
		const tables = readdirSync(assets).filter(
			(file) => file.endsWith(".js") && read(file).includes("/endpoints/:endpointId"),
		);
		const table = read(tables[0] ?? "none.js");
		// The stubs import the chunks, in the table or in the preload list that Vite writes beside it.
		const chunks = new Set(table.match(/routes-[\w-]+\.js/gu));
		const bodies = [...chunks].map((file) => read(file));

		expect(tables).toHaveLength(1);
		expect(table).not.toMatch(/\.slow\(\)|\.detail\(|\.list\(\)|from"\.\/queries-/u);
		// Six routes have `prefetch`. The three that prefetch `slow()` have the same code, so they share a chunk.
		expect(chunks.size).toBe(4);
		expect(bodies.every((body) => /\.(?:slow|detail|list|get)\(/u.test(body))).toBe(true);
	});

	it("the `prefetch` chunks load after hydration in a browser that is never idle", async () => {
		const page = await browser.newPage();
		// Why: Chromium runs an idle callback after a frame, and a page that draws nothing more after
		// hydration has none. Here no idle period comes at all, so only the callback's timeout runs it.
		await page.addInitScript(() => {
			globalThis.requestIdleCallback = (callback, options) =>
				options?.timeout == null
					? 0
					: Number(
							setTimeout(() => {
								callback({ didTimeout: true, timeRemaining: () => 0 });
							}, options.timeout),
						);
		});
		await page.goto(`${base("app")}/endpoints`, { waitUntil: "networkidle" });
		await prefetchChunksLoaded(page);

		expect(prefetchChunkFiles()).toHaveLength(4);

		await page.close();
	});

	it("a click with no hover starts its data request and its module request in the click's own task", async () => {
		const { page } = await openPage("app", "/endpoints");
		await prefetchChunksLoaded(page);
		await page.evaluate((target) => {
			const clickAt = performance.now();
			document.querySelector<HTMLAnchorElement>(`a[href="${target}"]`)?.click();
			// Why a busy main thread: a request that starts in a later task then starts after this time.
			// A real click has such a wait: the browser draws its frame before the next task, about 10 ms.
			let busyEnd = performance.now();
			const until = busyEnd + 50;
			while (busyEnd < until) {
				busyEnd = performance.now();
			}
			Reflect.set(globalThis, "clickTask", [clickAt, busyEnd]);
		}, "/endpoints/ep_0003");
		await page.waitForSelector("#endpoint");
		await page.waitForLoadState("networkidle");
		const early = await page.evaluate(() => {
			const [clickAt, busyEnd] = Reflect.get(globalThis, "clickTask") as [number, number];
			// Why `clickAt`: a request from before the click, such as a hover's, is not the click's.
			const startedEarly = (name: RegExp): boolean =>
				performance
					.getEntriesByType("resource")
					.some(
						(entry) =>
							name.test(entry.name) && entry.startTime >= clickAt && entry.startTime < busyEnd,
					);
			return {
				data: startedEarly(/\/api\/endpoints\/ep_0003$/u),
				module: startedEarly(/\/assets\/endpoint-[\w-]+\.js$/u),
			};
		});

		expect(early).toStrictEqual({ data: true, module: true });

		await page.close();
	});

	it("a prefetch that starts a navigation in its own call leaves the URL and the page at that navigation", async () => {
		const { page } = await openPage("app", "/endpoints");
		await prefetchChunksLoaded(page);
		// The detail page's query function starts a navigation before its request, as a redirect in an
		// API client does.
		await page.evaluate(() => {
			const send = globalThis.fetch;
			globalThis.fetch = async (input, init) => {
				const url = input instanceof globalThis.Request ? input.url : String(input);
				if (url.endsWith("/api/endpoints/ep_0003")) {
					document.querySelector<HTMLAnchorElement>('a[href="/endpoints?region=eu"]')?.click();
				}
				return send(input, init);
			};
		});

		await coldClick(page, "/endpoints/ep_0003");
		await page.waitForFunction(() => document.querySelectorAll("li").length === 7);
		await page.waitForTimeout(100);

		await expect(
			page.evaluate(() => [
				location.pathname + location.search,
				document.querySelector("h1")?.textContent,
			]),
		).resolves.toStrictEqual(["/endpoints?region=eu", "Endpoints"]);

		await page.close();
	});

	it("a client route's module that failed to load for an abandoned click loads again at the next click", async () => {
		const { page } = await openPage("app", "/endpoints");
		await page.route("**/assets/endpoint-*.js", async (route) => {
			await route.fulfill({ status: 503 });
		});
		const failed = page.waitForResponse((response) => response.status() === 503);
		// Why one task: the second click ends the first before React renders its page.
		await page.evaluate(() => {
			document.querySelector<HTMLAnchorElement>('a[href="/endpoints/ep_0003"]')?.click();
			document.querySelector<HTMLAnchorElement>('a[href="/usage"]')?.click();
		});
		await failed;
		await page.waitForSelector("#usage");
		await page.unroute("**/assets/endpoint-*.js");
		// Why a new link: the usage page has none to an endpoint, and the router handles any same-origin link.
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/endpoints/ep_0003";
			document.body.append(link);
		});

		await coldClick(page, "/endpoints/ep_0003");
		const shown = await page.waitForSelector("#endpoint, :text('Unexpected Application Error')");

		await expect(shown.getAttribute("id")).resolves.toBe("endpoint");

		await page.close();
	});

	it("a suspending client route with no Suspense boundary runs its query once", async () => {
		const { page } = await openPage("app", "/live");
		await page.waitForSelector("#live:text('live data')");
		await page.waitForTimeout(500);
		const onLoad = await page.evaluate(() => Reflect.get(globalThis, "liveCalls") as number);

		await page.goto(`${base("app")}/usage`);
		// Why a new link: the fixture's nav has none to `/live`, and the router handles any same-origin link.
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/live";
			document.body.append(link);
		});
		await coldClick(page, "/live");
		await page.waitForSelector("#live:text('live data')");
		await page.waitForTimeout(500);
		const afterNavigation = await page.evaluate(
			() => Reflect.get(globalThis, "liveCalls") as number,
		);

		expect([onLoad, afterNavigation]).toStrictEqual([1, 1]);

		await page.close();
	});

	it("the document carries the page's query data", async () => {
		const response = await fetch(`${base("app")}/endpoints`);

		expect(response.headers.get("x-ebi")).toBe("ppr");
		await expect(response.text()).resolves.toMatch(/https:\/\/app-19\.ngrok\.app/u);
	});

	it("a PPR document of a client page takes its layouts from the build and sends no Flight data", async () => {
		const response = await fetch(`${base("app")}/endpoints`);
		const html = await response.text();

		expect(response.headers.get("x-ebi")).toBe("ppr");
		expect(html).toContain("self.__EBI_BUILT=");
		expect(html).toContain('self.__EBI_PAGE.sent.push("');
		expect(html).not.toContain("__FLIGHT_DATA");
		// The server renders the rows into HTML from the same text that the browser parses.
		expect(html.match(/href="\/endpoints\/ep_\d+"/gu)).toHaveLength(20);
	});

	it.each([
		{ path: "/endpoints", selector: 'a[href="/endpoints/ep_0019"]' },
		// A route with params: the build's document has the build's params, and the page has its own.
		{ path: "/endpoints/ep_0003", selector: "#endpoint:text('https://app-3.ngrok.app')" },
	])(
		"$path hydrates on the build's layouts with no error, and its links navigate",
		async ({ path, selector }) => {
			const page = await browser.newPage();
			const errors: string[] = [];
			page.on("console", (message) => {
				if (message.type() === "error") {
					errors.push(message.text());
				}
			});
			page.on("pageerror", (error) => {
				errors.push(String(error));
			});
			await page.goto(`${base("app")}${path}`, { waitUntil: "networkidle" });
			const built = await page.evaluate(() => typeof Reflect.get(globalThis, "__EBI_PAGE"));
			await page.waitForSelector(selector);
			await page.click('a[href="/usage"]');
			await page.waitForSelector("#usage");

			expect(built).toBe("object");
			expect(errors).toStrictEqual([]);

			await page.close();
		},
	);

	it("a resumed PPR shell sends the Set-Cookie of its loaders", async () => {
		const signedIn = await fetch(`${base("app")}/endpoints`, {
			headers: { cookie: "session=abc" },
		});
		const signedOut = await fetch(`${base("app")}/endpoints`);

		expect(signedIn.headers.get("x-ebi")).toBe("ppr");
		expect(signedIn.headers.getSetCookie()).toStrictEqual(["session=abcx; Path=/; HttpOnly"]);
		expect(signedIn.headers.get("cache-control")).toBe("private, no-store");
		expect(signedOut.headers.get("x-ebi")).toBe("ppr");
		expect(signedOut.headers.getSetCookie()).toStrictEqual([]);
	});

	it("a document keeps the Set-Cookie of each loader, layout first", async () => {
		const response = await fetch(`${base("app")}/usage`, { headers: { cookie: "session=abc" } });

		expect(response.status).toBe(200);
		expect(response.headers.getSetCookie()).toStrictEqual([
			"session=abcx; Path=/; HttpOnly",
			"seen=usage; Path=/",
		]);
	});

	it("a navigation payload sends loader cookies and is not cached", async () => {
		const response = await fetch(`${base("app")}/usage/_ebi`, {
			headers: { ...tabBuild("app"), cookie: "session=abc" },
		});

		expect(response.headers.get("content-type")).toContain("text/x-component");
		expect(response.headers.getSetCookie()).toStrictEqual([
			"session=abcx; Path=/; HttpOnly",
			"seen=usage; Path=/",
		]);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
	});

	it("a redirect in a navigation payload keeps its Set-Cookie", async () => {
		const response = await fetch(`${base("app")}/usage/_ebi?leave`, { headers: tabBuild("app") });

		await expect(response.text()).resolves.toContain("/endpoints");
		expect(response.headers.getSetCookie()).toStrictEqual(["left=usage; Path=/"]);
	});

	it("a redirect that sets a cookie is not cached, also under a layout with a public cache", async () => {
		const response = await fetch(`${base("app")}/usage?leave`, {
			headers: { cookie: "shared=1" },
			redirect: "manual",
		});

		expect(response.status).toBe(302);
		expect(response.headers.getSetCookie()).toStrictEqual(["left=usage; Path=/"]);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
	});

	it("a redirect keeps its own cache policy, and one that sets a cookie is never cached", async () => {
		const answer = async (leave: string, cookie = ""): Promise<string> => {
			const response = await fetch(`${base("app")}/usage?leave=${leave}`, {
				headers: { cookie },
				redirect: "manual",
			});
			return `${response.status} ${response.headers.get("cache-control") ?? "none"}`;
		};

		expect({
			ownPublicWithCookie: await answer("public"),
			ownPrivateUnderPublicLayout: await answer("private", "shared=1"),
		}).toStrictEqual({
			ownPublicWithCookie: "302 private, no-store",
			ownPrivateUnderPublicLayout: "302 private, no-store",
		});
	});

	it("a redirect sends its cookies after a slower layout's cookies", async () => {
		const cookies = async (path: string): Promise<string[]> => {
			const response = await fetch(`${base("app")}${path}`, {
				headers: { ...tabBuild("app"), cookie: "session=abc" },
				redirect: "manual",
			});
			return response.headers.getSetCookie();
		};
		// The leaf clears the session last, so the browser drops it.
		const order = ["session=abcx; Path=/; HttpOnly", "session=; Max-Age=0; Path=/"];

		expect({
			document: await cookies("/usage?leave=signout"),
			navigation: await cookies("/usage/_ebi?leave=signout"),
		}).toStrictEqual({ document: order, navigation: order });
	});

	it("a layout's Content-Type does not replace a navigation redirect's", async () => {
		const response = await fetch(`${base("app")}/usage/_ebi?leave`, {
			headers: { ...tabBuild("app"), cookie: "shared=1" },
		});

		expect(response.headers.get("content-type")).toBe("text/x-component;charset=utf-8");
	});

	it("a payload varies on Accept and the build, also when a layout sets its own cache policy and Vary", async () => {
		const headers = async (path: string, accept: string): Promise<(string | null)[]> => {
			const response = await fetch(`${base("app")}${path}`, {
				headers: { ...tabBuild("app"), cookie: "shared=1", accept },
			});
			await response.body?.cancel();
			return ["content-type", "cache-control", "vary"].map((name) => response.headers.get(name));
		};

		// The layout lets a shared cache keep the redirect, so the cache must keep one for each format.
		// The page sets a cookie, so its segments are private.
		expect({
			json: await headers("/usage/_ebi?leave=plain", "application/vnd.ebi+json, text/x-component"),
			flight: await headers("/usage/_ebi?leave=plain", "*/*"),
			segments: await headers("/usage/_ebi", "application/vnd.ebi+json, text/x-component"),
		}).toStrictEqual({
			json: [
				"application/vnd.ebi+json;charset=utf-8",
				"public, max-age=60",
				"Accept, x-ebi-build, Cookie",
			],
			flight: [
				"text/x-component;charset=utf-8",
				"public, max-age=60",
				"Accept, x-ebi-build, Cookie",
			],
			segments: [
				"text/x-component;charset=utf-8",
				"private, no-store",
				"Accept, x-ebi-build, Cookie",
			],
		});
	});

	it("a prerendered route's loader that sets headers stops the build", async () => {
		const root = join(fixturesDirectory, ".headers-fail");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "app"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const shellFile = join(root, "app", "shell.tsx");
		writeFileSync(
			shellFile,
			readFileSync(shellFile, "utf8").replace("return session == null", "return false"),
		);
		try {
			await expect(buildFixture(".headers-fail")).rejects.toThrow("EBI_PRERENDER_HEADERS");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("a partial prerender shows its hole without React's 300 ms reveal hold", async () => {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			new MutationObserver((_records, observer) => {
				const list = document.querySelector("ul");
				if (list == null) {
					return;
				}
				// Why two times: the hole's HTML arrives in a hidden element, and React reveals it later.
				// The test measures only React's part, so a slow server cannot fail it.
				if (!Reflect.has(globalThis, "__arrivedAt")) {
					Reflect.set(globalThis, "__arrivedAt", performance.now());
				}
				if (list.closest("[hidden]") == null) {
					Reflect.set(globalThis, "__shownAt", performance.now());
					observer.disconnect();
				}
			}).observe(document, { childList: true, subtree: true });
		});
		await page.goto(`${base("app")}/endpoints`, { waitUntil: "networkidle" });
		const { shownAt, arrivedAt } = await page.evaluate(() => ({
			shownAt: Reflect.get(globalThis, "__shownAt") as number,
			arrivedAt: Reflect.get(globalThis, "__arrivedAt") as number,
		}));

		// React's hold keeps an arrived hole hidden until 300 ms after the shell's paint.
		expect(shownAt - arrivedAt).toBeLessThan(150);

		await page.close();
	});

	it("the first load makes no API request", async () => {
		const { page, requests } = await openPage("app", "/endpoints");

		expect(requests.filter((path) => path.startsWith("/api/"))).toStrictEqual([]);

		await page.close();
	});

	it("the app's Query client sees the errors of a query that a route `prefetch` started", async () => {
		const { page } = await openPage("app", "/endpoints");
		await page.evaluate(() => {
			const link = Object.assign(document.createElement("a"), {
				href: "/endpoints/ep_9999",
				textContent: "missing",
			});
			document.querySelector("h1")?.append(link);
		});
		await page.hover('a[href="/endpoints/ep_9999"]');
		// Why an endpoint that does not exist: its API answers 404, so the hover's prefetch fails, and
		// the app's cache records it. Why wait on the result: the failure comes after the hover.
		await page.waitForFunction(() => Reflect.get(globalThis, "failedQueries") != null, null, {
			timeout: 5000,
		});

		await expect(
			page.evaluate(() => Reflect.get(globalThis, "failedQueries") as unknown),
		).resolves.toStrictEqual([["endpoints", "ep_9999"]]);

		await page.close();
	});

	it("each server request gets its own Query client", async () => {
		const [ada = "", bob = ""] = await Promise.all(
			// Why odd names: a plain word such as "ada" is part of other text in the page, such as "readable".
			["ada-7f3q", "bob-9c1x"].map(async (name) =>
				(await fetch(`${base("app")}/who/${name}`)).text(),
			),
		);
		const client = (html: string): string | undefined =>
			/id="who" data-client="(?<id>\d+)"/u.exec(html)?.groups?.id;

		expect([ada.includes(">ada-7f3q<"), bob.includes(">bob-9c1x<")]).toStrictEqual([true, true]);
		expect([ada.includes("bob-9c1x"), bob.includes("ada-7f3q")]).toStrictEqual([false, false]);
		expect([client(ada), client(bob)]).toStrictEqual([
			expect.stringMatching(/^\d+$/u),
			expect.stringMatching(/^\d+$/u),
		]);
		expect(client(ada)).not.toBe(client(bob));
	});

	it("a bad path in `query.client` stops the build", async () => {
		await expect(
			resolveConfig(
				{
					root: join(fixturesDirectory, "app"),
					logLevel: "silent",
					plugins: [ebi({ routes: "./routes.ts", query: { client: "./app/missing.ts" } })],
				},
				"build",
			),
		).rejects.toThrow(/EBI_QUERY_CLIENT.*missing\.ts/u);
	});

	it("a prefetched navigation to a client route makes no request", async () => {
		const { page, requests } = await openPage("app", "/endpoints");
		await hover(page, "/endpoints/ep_0003");
		const during = await requestsDuring(requests, async () => {
			await page.click('a[href="/endpoints/ep_0003"]');
			await page.waitForSelector("#endpoint:text('app-3.ngrok.app')");
		});

		expect(during).toStrictEqual([]);

		await page.close();
	});

	it("a page whose query misses the budget keeps its own title and robots tag in the server HTML", async () => {
		const html = await (await fetch(`${base("app")}/slow/report`)).text();
		const head = html.split("</head>")[0] ?? "";

		expect(head.match(/<title>[^<]*<\/title>/gu)).toStrictEqual(["<title>Slow report</title>"]);
		expect(head.match(/<meta name="robots"[^>]*>/gu)).toStrictEqual([
			'<meta name="robots" content="noindex"/>',
		]);
	});

	it("a page whose query misses the budget has one title after it renders in the browser", async () => {
		const { page } = await openPage("app", "/slow/report");
		await page.waitForSelector("#slow-report");

		await expect(
			page.evaluate(() =>
				[...document.querySelectorAll("title")].map((title) => title.textContent),
			),
		).resolves.toStrictEqual(["Slow report"]);

		await page.close();
	});

	it("a page that renders in the browser under a layout leaves its head tags behind after a click away", async () => {
		const { page } = await openPage("app", "/slow/framed");
		await page.waitForSelector("#slow-report");
		const head = async (): Promise<string[][]> =>
			page.evaluate(() => [
				[...document.querySelectorAll("title")].map((title) => title.textContent),
				...['meta[name="robots"]', 'meta[name="description"]', 'link[rel="canonical"]'].map(
					(selector) =>
						[...document.querySelectorAll(selector)].map(
							(tag) => tag.getAttribute("content") ?? tag.getAttribute("href") ?? "",
						),
				),
			]);

		await expect(head()).resolves.toStrictEqual([
			["Slow report"],
			["noindex"],
			["Reports"],
			["/slow"],
		]);

		await hover(page, "/usage");
		await page.click('a[href="/usage"]');
		await page.waitForSelector("#usage");

		await expect(head()).resolves.toStrictEqual([["Console"], ["index"], [], []]);

		await page.goBack();
		await page.waitForSelector("#slow-report");

		await expect(head()).resolves.toStrictEqual([
			["Slow report"],
			["noindex"],
			["Reports"],
			["/slow"],
		]);

		await page.goForward();
		await page.waitForSelector("#usage");

		await expect(head()).resolves.toStrictEqual([["Console"], ["index"], [], []]);

		await page.close();
	});

	it("a page that its boundary replaces in the browser leaves the layout's head tags", async () => {
		const { page } = await openPage("app", "/slow/broken");
		await page.waitForSelector("#report-error");
		const head = async (): Promise<string[][]> =>
			page.evaluate(() => [
				[...document.querySelectorAll("title")].map((title) => title.textContent),
				[...document.querySelectorAll('meta[name="robots"]')]
					.map((meta) => meta.getAttribute("content") ?? "")
					.toSorted(),
			]);

		// Why `noindex`: ebi marks each error page. The layout's tags stay, and the page's go.
		await expect(head()).resolves.toStrictEqual([["Console"], ["index", "noindex"]]);

		// Back renders the kept page again, and the page that works now sets its own tags again.
		await page.evaluate(() => {
			Reflect.set(globalThis, "ebiReportWorks", true);
		});
		await page.click('a[href="/usage"]');
		await page.waitForFunction(() => location.pathname === "/usage");
		await page.goBack();
		await page.waitForSelector("h1:text('Broken report')");

		await expect(head()).resolves.toStrictEqual([["Broken report"], ["noindex"]]);

		await page.close();
	});

	it("filters by a search param on a client navigation, with no request", async () => {
		const { page, requests } = await openPage("app", "/endpoints");
		await hover(page, "/endpoints?region=eu");
		const during = await requestsDuring(requests, async () => {
			await page.click('a[href="/endpoints?region=eu"]');
			await page.waitForFunction(() => document.querySelectorAll("li").length < 20);
		});

		expect(during).toStrictEqual([]);
		expect(new URL(page.url()).search).toBe("?region=eu");
		// The fixture data puts every third endpoint in eu: 7 of 20.
		await expect(page.locator("li").count()).resolves.toBe(7);

		await page.close();
	});

	it("back after a navigation makes no request", async () => {
		const { page, requests } = await openPage("app", "/endpoints");
		await hover(page, "/endpoints/ep_0003");
		await page.click('a[href="/endpoints/ep_0003"]');
		await page.waitForSelector("#endpoint");
		const during = await requestsDuring(requests, async () => {
			await page.goBack();
			await page.waitForSelector("h1:text('Endpoints')");
		});

		expect(during).toStrictEqual([]);

		await page.close();
	});

	it("useMatches reads each route's handle on the first load and after a navigation", async () => {
		const { page } = await openPage("app", "/crumbs");

		// A server route's handle comes in the payload as a client reference.
		await expect(page.locator("#crumbs").textContent()).resolves.toBe("Server crumb");

		await page.click('a[href="/crumbs/client"]');
		await page.waitForSelector("#crumbs:text('Client crumb')");

		// A client route's handle comes from its module; the server route's is gone.
		await expect(page.locator("#crumbs").textContent()).resolves.toBe("Client crumb");

		await page.close();
	});

	it("a click on a link that is no longer the hovered one starts cold and shows only its page", async () => {
		const { page, requests } = await openPage("app", "/endpoints");
		await page.evaluate(() => {
			document
				.querySelector("nav")
				?.insertAdjacentHTML("beforeend", '<a href="/crumbs">Crumbs</a>');
		});
		await hover(page, "/usage");
		await hover(page, "/crumbs");
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/usage");
			await page.waitForSelector("#usage");
		});

		expect(during).toStrictEqual(["/usage/_ebi?_ebi_key=usage%40%2Fusage"]);
		await expect(page.locator("#crumbs").count()).resolves.toBe(0);

		await page.close();
	});

	it("a click keeps the prefetch that it waits for when the pointer moves to another link", async () => {
		const { page, requests } = await openPage("app", "/endpoints");
		await page.evaluate(() => {
			document
				.querySelector("nav")
				?.insertAdjacentHTML("beforeend", '<a href="/crumbs">Crumbs</a>');
			Reflect.set(globalThis, "__sameDocument", true);
		});
		// Why the delay: the click must take the prefetch while its request is still open.
		await page.route("**/usage/_ebi?*", async (route) => {
			await page.waitForTimeout(500);
			await route.continue();
		});
		await page.hover('a[href="/usage"]');
		await page.waitForTimeout(150);
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/usage");
			await page.hover('a[href="/crumbs"]');
			await page.waitForSelector("#usage");
		});

		expect(during.filter((url) => url.includes("usage"))).toStrictEqual([]);
		await expect(
			page.evaluate(() => Reflect.get(globalThis, "__sameDocument") === true),
		).resolves.toBe(true);

		await page.close();
	});

	it("a cold navigation to a server route makes one request", async () => {
		const { page, requests } = await openPage("app", "/endpoints");
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/usage");
			await page.waitForSelector("#usage");
		});

		expect(during).toStrictEqual(["/usage/_ebi?_ebi_key=usage%40%2Fusage"]);

		await page.close();
	});

	it("invalid search params send a 400 with the error page", async () => {
		const response = await fetch(`${base("app")}/endpoints?region=nope`);

		expect(response.status).toBe(400);
		await expect(response.text()).resolves.toMatch(/<h1>400 Bad Request<\/h1>/u);
	});

	it("a query past the server's budget resumes in the browser with no second request", async () => {
		const { page, requests } = await openPage("app", "/slow");
		await page.waitForSelector("#slow:text('late data')");

		expect(requests.filter((path) => path.startsWith("/api/"))).toStrictEqual([]);

		await page.close();
	});
});

describe("app with client layouts", () => {
	it("a document renders each client layout on the server, with its `handle`, and hydrates with no error", async () => {
		const html = await (await fetch(`${base("app-client")}/live/endpoints`)).text();
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`${base("app-client")}/live/endpoints`, { waitUntil: "networkidle" });
		await page.click("#shell-counter");

		expect(html).toContain('<p id="crumbs">Console / Shell</p>');
		expect(html.match(/<li>/gu)).toHaveLength(20);
		expect(/<head>.*<title>Console<\/title>.*<\/head>/su.test(html)).toBe(true);

		await expect(page.textContent("#shell-counter")).resolves.toBe("shell 1");
		expect(errors).toStrictEqual([]);

		await page.close();
	});

	it("the modules of a document's client routes load together, not each after its layout's", async () => {
		const page = await browser.newPage();
		const early: string[] = [];
		let held = true;
		page.on("request", (request) => {
			if (held) {
				early.push(new URL(request.url()).pathname);
			}
		});
		// The root layout's module answers late. The modules of the routes under it must not wait for it.
		await page.route("**/assets/root-*.js", async (route) => {
			await new Promise((resolve) => {
				setTimeout(resolve, 300);
			});
			held = false;
			await route.continue();
		});
		await page.goto(`${base("app-client")}/live/endpoints`, { waitUntil: "networkidle" });

		expect(early.some((path) => /\/assets\/shell-/u.test(path))).toBe(true);
		expect(early.some((path) => /\/assets\/endpoints-/u.test(path))).toBe(true);
		await expect(page.locator("li").count()).resolves.toBe(20);

		await page.close();
	});

	/** The file name of each script that a document's head preloads, and of each stylesheet in it. */
	async function headFiles(
		fixture: Fixture,
		path: string,
	): Promise<{ modules: string[]; styles: string[] }> {
		const html = await (await fetch(`${base(fixture)}${path}`)).text();
		const head = html.slice(0, html.indexOf("</head>"));
		const files = (rel: string): string[] =>
			(head.match(/<link[^>]*>/gu) ?? [])
				.filter((link) => link.includes(`rel="${rel}"`))
				.map((link) => /href="\/assets\/(?<name>[^"]*)"/u.exec(link)?.groups?.name ?? link)
				// The name with no hash, such as `shell` for `shell-1a2b3c4d.js`.
				.map((name) => name.replace(/-[\w-]{8}\.(?:js|css)$/u, ""));
		return { modules: files("modulepreload"), styles: files("stylesheet") };
	}

	it.for(["/live/endpoints", "/endpoints"])(
		"the head of %s preloads the entry with its imports, and the module, the styles, and the `prefetch` chunk of each client route",
		async (path) => {
			const { modules, styles } = await headFiles("app-client", path);

			expect(modules.slice(0, 3)).toStrictEqual(["index", "router", "query"]);
			// The root layout, the shell with its import, the page with its imports, and its `prefetch`.
			expect(modules.slice(4)).toStrictEqual([
				"root",
				"shell",
				"crumbs",
				"endpoints",
				"useSuspenseQuery",
				"queries",
				"routes",
			]);
			expect(styles).toStrictEqual(["shell"]);
		},
	);

	it("a document preloads no module of a route that does not render", async () => {
		const missing = await headFiles("app-client", "/nope");
		const closed = await headFiles("layouts", "/shut");

		// A 404 renders the outer layout only.
		expect(missing.modules.slice(4)).toStrictEqual(["root"]);
		// The server layout of `/shut` renders no outlet, so its client page does not render.
		expect(closed.modules.filter((name) => name === "plain")).toStrictEqual([]);
	});

	it("a document of a client page under server layouts preloads the page's module", async () => {
		const { modules } = await headFiles("app", "/live");

		expect(modules).toContain("live");
	});

	it("a client layout's styles apply with no JavaScript", async () => {
		const context = await browser.newContext({ javaScriptEnabled: false });
		const page = await context.newPage();
		await page.goto(`${base("app-client")}/live/endpoints`);
		const color = await page
			.locator("#shell-counter")
			.evaluate((node) => getComputedStyle(node).color);

		expect(color).toBe("rgb(1, 2, 3)");

		await context.close();
	});

	/** The handler of the fixture's build. Why not its server: a host gives the nonce, and the server has none. */
	async function builtHandler(): Promise<{
		fetch: (request: globalThis.Request, context: { nonce: string }) => Promise<Response>;
	}> {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build's entry has this shape.
		const build = (await import(
			pathToFileURL(join(fixturesDirectory, "app-client", "build", "server", "rsc", "index.js"))
				.href
		)) as { default: Awaited<ReturnType<typeof builtHandler>> };
		return build.default;
	}

	it.for(["/live/endpoints", "/endpoints"])(
		"a client layout's stylesheet in the document of %s has the request's nonce",
		async (path) => {
			const handler = await builtHandler();
			const response = await handler.fetch(new globalThis.Request(`http://app.example${path}`), {
				nonce: "bm9uY2U",
			});
			const html = await response.text();

			// Why: a policy with a nonce in `style-src` blocks a stylesheet with no nonce.
			expect(/<link[^>]*rel="stylesheet"[^>]*>/u.exec(html)?.[0]).toContain('nonce="bm9uY2U"');
		},
	);

	it("a document leaves its request to the garbage collector when it ends", () => {
		// Why its own process: the test runner keeps the values of a test in memory.
		const kept = execFileSync(
			process.execPath,
			["--expose-gc", join(import.meta.dirname, "request-memory.ts"), "app-client", "/endpoints"],
			{ env: { ...process.env, NODE_ENV: "production" }, encoding: "utf8" },
		);

		// Why: React keeps the last value of a context. A function of one render as that value kept
		// the request of the render.
		expect(kept.trim()).toBe("0");
	});

	it("the stylesheets of a document's routes are in route order, so a page's rule overrides its layouts' rules", async () => {
		const { styles } = await headFiles("layouts", "/tone");
		const context = await browser.newContext({ javaScriptEnabled: false });
		const page = await context.newPage();
		await page.goto(`${base("layouts")}/tone`);
		const color = await page.locator("#tone").evaluate((node) => getComputedStyle(node).color);
		await context.close();

		// A client layout, a server layout, and a client page, as after a navigation.
		expect(styles).toStrictEqual(["tint", "wash", "tone"]);
		expect(color).toBe("rgb(0, 0, 255)");
	});

	it("a client page in the hole of a PPR shell has its styles when the hole fills, before the app starts", async () => {
		const page = await browser.newPage();
		const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
		// The entry does not arrive, so the app does not start, and no module loads a stylesheet.
		await page.route("**/assets/index-*.js", async (route) => {
			await held;
			await route.continue();
		});
		await page.goto(`${base("layouts")}/veiled`, { waitUntil: "commit" });
		await page.waitForSelector("#veiled");
		const color = await page.locator("#veiled").evaluate((node) => getComputedStyle(node).color);
		release(undefined);

		expect(color).toBe("rgb(4, 5, 6)");

		await page.close();
	});

	it("a document asks for the stylesheet of a client page before the page's query answers", async () => {
		const response = await fetch(`${base("layouts")}/dyed`);
		const reader = response.body?.getReader();
		const first = new TextDecoder().decode((await reader?.read())?.value);
		await reader?.cancel();

		// Why: the page renders its stylesheet after its query, and the browser can load it during the wait.
		expect(first).not.toContain('id="dyed"');
		expect(
			(first.match(/<link[^>]*>/gu) ?? []).filter(
				(link) =>
					link.includes('rel="preload"') && /href="\/assets\/dyed-[\w-]{8}\.css"/u.test(link),
			),
		).toHaveLength(1);
	});

	/** The tags of a document that give a nonce to Vite's loader. */
	async function loaderNonceTags(path: string, headers: Record<string, string>): Promise<string[]> {
		const html = await (await fetch(`${base("layouts")}${path}`, { headers })).text();
		return html.match(/<meta property="csp-nonce"[^>]*>/gu) ?? [];
	}

	// A PPR shell, a static page, and a page that each request renders.
	it.for(["/dyed", "/shut", "/tone"])(
		"the document of %s has no tag for Vite's loader with no nonce",
		async (path) => {
			const tags = await loaderNonceTags(path, {});

			// Why: the tag then says nothing, and a static page never has a nonce.
			expect(tags).toStrictEqual([]);
		},
	);

	it.for(["/dyed", "/tone"])(
		"the document of %s gives Vite's loader the request's nonce",
		async (path) => {
			const tags = await loaderNonceTags(path, { "x-test-nonce": "bm9uY2U" });

			expect(tags).toStrictEqual(['<meta property="csp-nonce" nonce="bm9uY2U"/>']);
		},
	);

	it("a client page that waits for its query gets its styles under a policy with a nonce in `style-src`", async () => {
		const context = await browser.newContext({ extraHTTPHeaders: { "x-test-nonce": "bm9uY2U" } });
		const page = await context.newPage();
		const thrown: string[] = [];
		page.on("pageerror", (error) => {
			thrown.push(String(error));
		});
		await page.goto(`${base("layouts")}/dyed`, { waitUntil: "networkidle" });
		// Why no wait for the element: a page whose import fails has none, and the check must fail then.
		const color = await page.evaluate(
			"(() => { const node = document.querySelector('#dyed'); return node == null ? null : getComputedStyle(node).color; })()",
		);
		const sheets = await page
			.locator('link[rel="stylesheet"][href*="/assets/dyed-"]')
			.evaluateAll((links) =>
				links.map((link) => (link instanceof HTMLLinkElement ? link.nonce : "")),
			);
		await context.close();

		// Why: Vite's loader adds the page's stylesheet when the browser imports the page's module, before
		// the server sends the page. With no nonce, the policy blocks it, and the import fails.
		expect(thrown).toStrictEqual([]);
		expect(color).toBe("rgb(7, 8, 9)");
		expect(sheets.length).toBeGreaterThan(0);
		expect(sheets.filter((nonce) => nonce !== "bm9uY2U")).toStrictEqual([]);
	});

	it("a document of a server page preloads no `prefetch` chunk", async () => {
		const { modules } = await headFiles("layouts", "/tagged");

		// Why: the page hydrates without it, and the router loads it when the browser is idle.
		expect(modules.filter((name) => name === "routes" || name === "queries")).toStrictEqual([]);
	});

	it.for([
		{ path: "/endpoints", call: /\.list\(\)/u },
		{ path: "/endpoints/ep_0003", call: /\.detail\(/u },
	])("the head of $path preloads the `prefetch` chunk of its own page", async ({ path, call }) => {
		const html = await (await fetch(`${base("app-client")}${path}`)).text();
		const head = html.slice(0, html.indexOf("</head>"));
		const files = [...head.matchAll(/href="\/assets\/(?<file>routes-[\w-]+\.js)"/gu)].map(
			(match) => match.groups?.file ?? "",
		);
		const assets = join(fixturesDirectory, "app-client", "build", "client", "assets");

		expect(files).toHaveLength(1);
		// Why the code of the chunk: it shows the route of the chunk with no read of the build's list.
		expect(readFileSync(join(assets, files[0] ?? "none.js"), "utf8")).toMatch(call);
	});

	it("the modules of a document's client routes do not wait for the router's chunk", async () => {
		const page = await browser.newPage();
		const early: string[] = [];
		let held = true;
		page.on("request", (request) => {
			if (held) {
				early.push(new URL(request.url()).pathname);
			}
		});
		// The router's chunk answers late. Before, each route's module loaded only after it ran.
		await page.route("**/assets/router-*.js", async (route) => {
			await new Promise((resolve) => {
				setTimeout(resolve, 300);
			});
			held = false;
			await route.continue();
		});
		await page.goto(`${base("app-client")}/live/endpoints`, { waitUntil: "networkidle" });

		expect(
			["root", "shell", "endpoints", "routes"].filter((name) =>
				early.some((path) => path.startsWith(`/assets/${name}-`)),
			),
		).toStrictEqual(["root", "shell", "endpoints", "routes"]);
		await expect(page.locator("li").count()).resolves.toBe(20);

		await page.close();
	});

	it("a navigation under a client layout keeps the layout's state and asks for no payload", async () => {
		const { page, requests } = await openPage("app-client", "/endpoints");
		await page.click("#shell-counter");
		const before = requests.length;
		await coldClick(page, "/endpoints/ep_0003");
		await page.waitForSelector("#endpoint");
		await page.waitForLoadState("networkidle");

		await expect(page.textContent("#shell-counter")).resolves.toBe("shell 1");
		expect(requests.slice(before).filter((path) => PAYLOAD.test(path))).toStrictEqual([]);

		await page.close();
	});

	it("a navigation into another client layout renders it, with its `handle`", async () => {
		const { page } = await openPage("app-client", "/endpoints");
		await page.click('a[href="/team/members"]');
		await page.waitForSelector("#members");

		await expect(page.textContent("#crumbs")).resolves.toBe("Console / Team");
		await expect(page.locator("#shell-counter").count()).resolves.toBe(0);

		await page.close();
	});

	it("a client layout's `ErrorBoundary` renders the error of a page under it in a document", async () => {
		const failed = await fetch(`${base("app-client")}/broken`);
		const refused = await fetch(`${base("app-client")}/endpoints?region=xx`);

		expect(failed.status).toBe(500);
		await expect(failed.text()).resolves.toContain(
			'<p id="shell-error">Unexpected Server Error</p>',
		);
		expect(refused.status).toBe(400);
		await expect(refused.text()).resolves.toContain('<p id="shell-error">');
	});

	it("a document with the `ErrorBoundary` of a client layout hydrates with no error", async () => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`${base("app-client")}/broken`, { waitUntil: "networkidle" });
		// Why the click: the server's HTML has the text with no hydration.
		await page.click("#shell-error-counter");

		await expect(page.textContent("#shell-error")).resolves.toBe("Unexpected Server Error");
		await expect(page.textContent("#shell-error-counter")).resolves.toBe("error 1");
		expect(errors).toStrictEqual([]);

		await page.close();
	});

	it("the first request after a client layout's module fails to load on the server renders an outer layout's `ErrorBoundary`", async () => {
		// Why no other check asks for this path: the module's load must still be pending in this request.
		const response = await fetch(`${base("app-client")}/flaky/endpoints?region=xx`);

		const html = await response.text();

		expect(response.status).toBe(400);
		expect(html).toContain('<p id="shell-error">');
		// The fallback reads the matches: the root, the shell, the layout that failed, and the page.
		expect(html).toContain('<p id="shell-error-matches">4</p>');
	});

	it("the first error document of a server loads the modules of its client routes together", async () => {
		// Why no other check asks for this path: the server must not hold the modules yet.
		const response = await fetch(`${base("app-client")}/held/page?region=xx`);
		const html = await response.text();
		const spread = /<p id="held-spread">(?<ms>\d+)<\/p>/u.exec(html)?.groups?.ms;

		expect(response.status).toBe(400);
		// Each module waits 150 ms before it loads. One after the other, the last module starts 300 ms
		// after the first.
		expect(Number(spread ?? Number.NaN)).toBeLessThan(100);
	});

	it("a client layout's `ErrorBoundary` renders the error of a page under it after a click", async () => {
		const { page } = await openPage("app-client", "/endpoints");
		await page.click('a[href="/broken"]');
		await page.waitForSelector("#shell-error");

		await expect(page.textContent("#shell-error")).resolves.toBe("the page failed");
		// The fallback has no child route, as in a document.
		await expect(page.textContent("#shell-error-outlet")).resolves.toBe("no child route");

		await page.click("body");
		await page.goBack();
		await page.waitForSelector("#shell-counter");

		await expect(page.locator("#shell-error").count()).resolves.toBe(0);

		await page.close();
	});

	it("a revalidation at the same URL renders the page again in place of a client layout's `ErrorBoundary`", async () => {
		const { page } = await openPage("app-client", "/endpoints");
		await page.click('a[href="/broken"]');
		await page.waitForSelector("#shell-error");
		await page.click("#shell-error-retry");
		await page.waitForSelector("#fixed");

		await expect(page.locator("#shell-error").count()).resolves.toBe(0);
		expect(new URL(page.url()).pathname).toBe("/broken");

		await page.close();
	});

	it("a navigation into a client layout whose module fails to load shows the error page, and the next one loads it", async () => {
		const { page } = await openPage("app-client", "/endpoints");
		let fail = true;
		await page.route("**/assets/team-*.js", async (route) => {
			await (fail ? route.fulfill({ status: 503 }) : route.continue());
		});
		await page.click('a[href="/team/members"]');
		await page.waitForSelector("text=Unexpected Application Error");

		expect(new URL(page.url()).pathname).toBe("/team/members");

		fail = false;
		await page.goBack();
		await page.waitForSelector("#shell-counter");
		await page.click('a[href="/team/members"]');
		await page.waitForSelector("#members");

		await expect(page.textContent("#crumbs")).resolves.toBe("Console / Team");

		await page.close();
	});
});

/** A browser's user agent. Why: `fetch` in Node sends one that ebi takes for a bot. */
const BROWSER =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

describe("layouts", () => {
	/** The text of each `<p>` and `<b>` of the fixture, by its id. */
	function texts(html: string): Record<string, string> {
		return Object.fromEntries(
			[...html.matchAll(/<[pb] id="(?<id>[\w-]+)">(?<text>[^<]*)</gu)].map((match) => [
				match.groups?.id ?? "",
				match.groups?.text ?? "",
			]),
		);
	}

	/** Opens a page and returns its texts after hydration, with each console error. */
	async function hydrated(path: string): Promise<{ shown: unknown; errors: string[] }> {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("console", (message) => {
			if (message.type() === "error") {
				errors.push(message.text());
			}
		});
		page.on("pageerror", (error) => {
			errors.push(String(error));
		});
		await page.goto(`${base("layouts")}${path}`, { waitUntil: "networkidle" });
		const shown = await page.evaluate(() => ({
			built: typeof Reflect.get(globalThis, "__EBI_PAGE"),
			ids: [
				document.querySelector("#outer-id")?.textContent,
				document.querySelector("#inner-id")?.textContent,
			],
			shape: document.querySelector("#shape")?.textContent,
			items: document.querySelector("#items")?.textContent,
		}));
		await page.close();
		return { shown, errors };
	}

	/** A browser's user agent. Why: a document for a bot, such as Node's `fetch`, waits for each boundary. */
	const asBrowser = { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" };

	/**
	 * Opens a page in the browser and returns the text of each `<p>` and `<b>` after hydration, by
	 * its id, with each error that the page threw and the result of `after`. Why `userAgent`: ebi
	 * takes that of headless Chromium for a bot, which gets a full render and no PPR shell.
	 */
	async function loaded<Result = undefined>(
		path: string,
		after?: (page: Page) => Promise<Result>,
		userAgent?: string,
	): Promise<{ shown: Record<string, string>; thrown: string[]; result: Result | undefined }> {
		const page = await browser.newPage(userAgent == null ? {} : { userAgent });
		const thrown: string[] = [];
		page.on("pageerror", (error) => {
			thrown.push(String(error));
		});
		await page.goto(`${base("layouts")}${path}`, { waitUntil: "networkidle" });
		const result = await after?.(page);
		const shown = texts(await page.content());
		await page.close();
		return { shown, thrown, result };
	}

	it("a request renders no Flight for a client page whose layouts are the build's", async () => {
		const first = await fetch(`${base("layouts")}/plain`);
		const second = await fetch(`${base("layouts")}/plain`);
		const html = [await first.text(), await second.text()];

		expect(first.headers.get("x-ebi")).toBe("ppr");
		expect(html[0]).toContain("self.__EBI_BUILT=");
		// The queries go out as JSON text, and the document has no Flight data of the request.
		expect(html[0]).toContain('self.__EBI_PAGE.sent.push("');
		expect(html[0]).not.toContain("__FLIGHT_DATA");
		// Why two requests: the layout's context is an iterator, which one render uses up.
		expect(html.map((text) => texts(text))).toStrictEqual(
			Array.from({ length: 2 }, () => ({
				"outer-id": "_S_1_",
				"inner-id": "_S_2_",
				shape: "round",
				items: "pear",
				"loader-data": "null",
				// Why: the page gets the params of the router's view, which are frozen, as in the browser.
				params: "frozen",
				"gate-reader": "none",
			})),
		);
	});

	it("the build's layouts and the page come before the script that starts the app", async () => {
		const html = await (await fetch(`${base("layouts")}/plain`)).text();
		// The last text is of the bootstrap script: it stores its nonce, then imports the app.
		const places = ["self.__EBI_BUILT=", "self.__EBI_PAGE=", ".nonce;import("].map((text) =>
			html.indexOf(text),
		);

		expect(places).not.toContain(-1);
		// Why: the browser can run the app before the rest of the document arrives, and the app reads
		// the two values when it starts.
		expect(places).toStrictEqual(places.toSorted((a, b) => a - b));
	});

	it("a page on the build's layouts gets the request's nonce from `useNonce()`", async () => {
		// Why the built handler: the host gives the nonce, and this fixture's server has no host.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build's entry has this shape.
		const build = (await import(
			pathToFileURL(join(import.meta.dirname, "fixtures/layouts/build/server/rsc/index.js")).href
		)) as {
			default: {
				fetch: (request: globalThis.Request, context: { nonce: string }) => Promise<Response>;
			};
		};
		const response = await build.default.fetch(new globalThis.Request("http://app.example/plain"), {
			nonce: "bm9uY2U",
		});
		const html = await response.text();

		expect(html).toContain("self.__EBI_PAGE=");
		expect(/<script[^>]*id="page-script"[^>]*>/u.exec(html)?.[0]).toContain('nonce="bm9uY2U"');
	});

	it("handleError gets an error of the HTML render of a page on the build's layouts", async () => {
		const html = await (await fetch(`${base("layouts")}/breaks`)).text();
		const handled: { message: string; url: string }[] = await (
			await fetch(`${base("layouts")}/handled`)
		).json();

		expect(html).toContain("self.__EBI_PAGE=");
		expect(handled.filter((entry) => entry.url.endsWith("/breaks"))).toStrictEqual([
			{ message: "the page failed on the server", url: expect.stringContaining("/breaks") },
		]);
	});

	it.each([
		// The shell of the prerendered page goes out before the error.
		{ name: "throws", path: "/throws", status: 200 },
		// Why a 500: Node's `fetch` is a bot to the server, so its document waits for the whole page.
		{ name: "fails after a wait", path: "/refuses", status: 500 },
	])(
		"a `prefetch` that $name in the first request of a server does not stop the server",
		async ({ path, status }) => {
			// Why a new server: its first request waits for the ssr module, which the fixture's Query client
			// makes slow. The queries' promise had no rejection handler until that module loaded, and a
			// rejection with no handler stops Node.
			const server = await serveFixture("layouts");
			const first = await fetch(`${server.url}${path}`);
			await first.text();
			// Why the wait: Node stops for a rejection with no handler after the tasks of its turn.
			await new Promise((resolve) => {
				setTimeout(resolve, 50);
			});
			const second = await fetch(`${server.url}/plain`).then(
				(response) => response.status,
				() => "no answer",
			);
			server.close();

			expect([first.status, second]).toStrictEqual([status, 200]);
		},
	);

	it("a layout that reads `isPrerendering()` renders for the request", async () => {
		const html = await (await fetch(`${base("layouts")}/staged`)).text();

		expect(html).not.toContain("__EBI_BUILT");
		// The layout gives its page the value of a request, not the value of the build.
		expect(texts(html).items).toBe("request");
	});

	it("a preload from the Flight data of a query reaches the HTML", async () => {
		const html = await (await fetch(`${base("layouts")}/hinted`)).text();

		expect(html).toContain("self.__EBI_PAGE.sent.push(0)");
		expect(html).toContain('<link rel="preload" href="/photo.png" as="image"/>');
	});

	it("query data that JSON does not hold goes out as Flight data", async () => {
		const response = await fetch(`${base("layouts")}/probe`);
		const html = await response.text();

		expect(response.headers.get("x-ebi")).toBe("ppr");
		expect(html).toContain("self.__EBI_PAGE=");
		// The script tells the browser to read the queries from the Flight data.
		expect(html).toContain("self.__EBI_PAGE.sent.push(0)");
		expect(html).toContain("__FLIGHT_DATA");
		// Why the entries: the server must render what the browser decodes from Flight.
		expect(texts(html).shape).toBe("x,1");
	});

	it.each([
		{ name: "JSON text", path: "/plain", shape: "round" },
		{ name: "Flight data", path: "/probe", shape: "x,1" },
		{ name: "the promise of a late query", path: "/late", shape: "ready" },
	])(
		"a page with the build's layouts hydrates its queries from $name with no error",
		async ({ path, shape }) => {
			const { shown, errors } = await hydrated(path);

			expect(shown).toStrictEqual({
				built: "object",
				ids: ["_S_1_", "_S_2_"],
				shape,
				items: "pear",
			});
			expect(errors).toStrictEqual([]);
		},
	);

	it.each([
		{
			reader: "a visitor with no JavaScript",
			agent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0",
		},
		{
			reader: "a crawler",
			agent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
		},
	])(
		"a prerendered server page whose query misses its budget has its tags in the head for $reader",
		async ({ agent }) => {
			const response = await fetch(`${base("layouts")}/tagged`, {
				headers: { "user-agent": agent },
			});
			const html = await response.text();
			const head = html.split("</head>")[0] ?? "";

			expect(response.headers.get("x-ebi")).toBe("ppr");
			// Why the head of the HTML: neither reader runs the script that renders the page.
			expect(head.match(/<title>[^<]*<\/title>/gu)).toStrictEqual(["<title>Tagged</title>"]);
			expect(head.match(/<meta name="robots"[^>]*>/gu)).toStrictEqual([
				'<meta name="robots" content="noindex"/>',
			]);
			expect(head.match(/<link rel="canonical"[^>]*>/gu)).toStrictEqual([
				'<link rel="canonical" href="/tagged"/>',
			]);
			// The body has no other copy.
			expect(html.match(/<title>|<meta name="robots"|<link rel="canonical"/gu)).toHaveLength(3);
		},
	);

	it.each([
		{
			name: "the build's tags",
			path: "/plain",
			heads: false,
			flight: false,
			robots: '<meta name="robots" content="index">',
		},
		{
			name: "other tags than the build's, from JSON text",
			path: "/plain?hide",
			heads: true,
			flight: false,
			robots: '<meta name="robots" content="noindex">',
		},
		{
			name: "a tag that JSON does not hold, from Flight data",
			path: "/plain?hide&big",
			heads: false,
			flight: true,
			robots: '<meta name="robots" content="noindex">',
		},
	])(
		"a page with the build's layouts and $name has one copy of each tag after hydration",
		async ({ path, heads, flight, robots }) => {
			const html = await (await fetch(`${base("layouts")}${path}`)).text();
			const page = await browser.newPage();
			const errors: string[] = [];
			page.on("console", (message) => {
				if (message.type() === "error") {
					errors.push(message.text());
				}
			});
			await page.goto(`${base("layouts")}${path}`, { waitUntil: "networkidle" });
			await page.waitForSelector("#shape");
			const tags = await page.evaluate(() =>
				[...document.querySelectorAll('title, meta[name="robots"]')].map((node) => node.outerHTML),
			);
			await page.close();

			// How the browser gets the layouts' tags: with the page, or with the document's Flight data.
			expect({
				heads: /self\.__EBI_PAGE=.*heads/u.test(html),
				flight: html.includes("__FLIGHT_DATA"),
			}).toStrictEqual({ heads, flight });
			expect(html.split("</head>")[0]).toContain(robots.replace(">", "/>"));
			expect(tags).toStrictEqual(["<title>ebi layouts fixture</title>", robots]);
			expect(errors).toStrictEqual([]);
		},
	);

	it("a request's link that React leaves in its place hydrates with no new render", async () => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("console", (message) => {
			if (message.type() === "error") {
				errors.push(message.text());
			}
		});
		page.on("pageerror", (error) => {
			errors.push(String(error));
		});
		// Why the mark: a new render of the page in the browser makes a new input.
		await page.goto(`${base("layouts")}/tagged?srcset`, { waitUntil: "commit" });
		await page.waitForSelector("#draft");
		await page.evaluate(() => {
			Reflect.set(document.querySelector("#draft") ?? {}, "ebiFirst", true);
		});
		await page.waitForLoadState("networkidle");
		const state = await page.evaluate(() => ({
			first: Reflect.get(document.querySelector("#draft") ?? {}, "ebiFirst") === true,
			links: document.querySelectorAll('link[rel="preload"][imagesrcset]').length,
		}));
		await page.close();

		expect(errors).toStrictEqual([]);
		expect(state).toStrictEqual({ first: true, links: 1 });
	});

	it.each([
		{ name: "a number that is 0", search: "", tag: 'meta[property="product:price:amount"]' },
		{ name: "an object", search: "?object", tag: 'meta[name="edition"]' },
	])(
		"a tag with $name as its content has one copy after hydration, and none on the next page",
		async ({ search, tag }) => {
			const page = await browser.newPage();
			await page.goto(`${base("layouts")}/tagged${search}`, { waitUntil: "networkidle" });
			const count = async (): Promise<number> =>
				page.evaluate((selector) => document.querySelectorAll(selector).length, tag);
			const first = await count();
			await page.evaluate(() => {
				const link = document.createElement("a");
				link.href = "/plain";
				document.body.append(link);
				link.click();
			});
			await page.waitForSelector("#shape");
			const next = await count();
			await page.close();

			expect({ first, next }).toStrictEqual({ first: 1, next: 0 });
		},
	);

	it("a page's own canonical link of a request replaces its layout's in the shell", async () => {
		const canonical = async (path: string): Promise<RegExpMatchArray | null> =>
			(await (await fetch(`${base("layouts")}${path}`)).text()).match(
				/<link rel="canonical[^>]*>/gu,
			);

		await expect(canonical("/sheeted")).resolves.toStrictEqual([
			'<link rel="canonical stylesheet" href="data:text/css,"/>',
		]);
		await expect(canonical("/sheeted?own")).resolves.toStrictEqual([
			'<link rel="canonical" href="/sheeted"/>',
		]);
	});

	it("a static page whose prerender had a place for the tags keeps no nonce of the build", async () => {
		const html = await (await fetch(`${base("layouts")}/shut`)).text();

		expect(html.match(/<title>[^<]*<\/title>/gu)).toStrictEqual(["<title>Closed</title>"]);
		expect(html.match(/<link rel="preload"[^>]*>/gu)).toStrictEqual([
			'<link rel="preload" as="image" href="/closed.png"/>',
		]);
	});

	it("a document loads no module of a client page under a server layout that renders no outlet", async () => {
		const { page, requests } = await openPage("layouts", "/shut");

		await expect(page.title()).resolves.toBe("Closed");
		expect(requests.filter((path) => path.startsWith("/assets/plain-"))).toStrictEqual([]);

		await page.close();
	});

	it("a request's tag that React refuses renders the document's error page", async () => {
		const response = await fetch(`${base("layouts")}/tagged?style`);
		const html = await response.text();

		expect(response.status).toBe(500);
		expect(response.headers.get("content-type")).toContain("text/html");
		expect(html).toContain("<html");
	});

	it("a PPR page's tag that React refuses stops the build with its route and its keys", async () => {
		const root = join(fixturesDirectory, ".meta-tag-fail");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "layouts"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const file = join(root, "app", "tagged.tsx");
		writeFileSync(
			file,
			readFileSync(file, "utf8").replace('url.searchParams.has("style")', "true"),
		);
		// Why: the page's `robots` tag replaces this one, so it does not render and is not the cause.
		const layout = join(root, "app", "root.tsx");
		writeFileSync(
			layout,
			readFileSync(layout, "utf8").replace(
				'{ name: "robots", content: url.searchParams.has("hide") ? "noindex" : "index" }',
				'{ name: "robots", content: "index", ...(url.pathname === "/tagged" && { style: "color: blue" }) }',
			),
		);
		try {
			await expect(buildFixture(".meta-tag-fail")).rejects.toThrow(
				/EBI_META_TAG.*route `tagged`, the tag with `name`, `style`: /su,
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("a page with no HTML before its first hole gets no shell, and each request renders it", async () => {
		const response = await fetch(`${base("layouts")}/bare`);
		const html = await response.text();

		const page = await browser.newPage();
		await page.goto(`${base("layouts")}/bare`, { waitUntil: "networkidle" });
		const mode = await page.evaluate(() => document.compatMode);
		await page.close();

		// Why no shell: a resume of it renders the whole document, and gives an error no status.
		expect(response.headers.get("x-ebi")).toBeNull();
		expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
		expect(html).toContain('<strong id="ready">ready</strong>');
		expect(mode).toBe("CSS1Compat");
	});

	it("a document with no Suspense boundary above a query that misses its budget waits for the query", async () => {
		/** The status of a document, and the number of the query's run that it shows. */
		const run = async (): Promise<{ status: number; run: number }> => {
			const response = await fetch(`${base("layouts")}/bare-late`, { headers: asBrowser });
			const html = await response.text();
			return { status: response.status, run: Number(texts(html).slow?.replace("server:", "")) };
		};
		const first = await run();
		const second = await run();
		const { shown, thrown } = await loaded("/bare-late");
		const handled: { url: string }[] = await (await fetch(`${base("layouts")}/handled`)).json();

		// Why not a 500: the route waits for the server's request, and renders with its data.
		expect(first.status).toBe(200);
		// Why: the page reads the result of the request of `prefetch`. A request of its own would be a
		// second run for each document.
		expect(second.run - first.run).toBe(1);
		// Why not `browser:1`: the browser resumes the server's request, and starts none.
		expect(shown.slow).toMatch(/^server:\d+$/u);
		expect(thrown).toStrictEqual([]);
		expect(handled.filter((entry) => entry.url.endsWith("/bare-late"))).toStrictEqual([]);
	});

	it("a document that waits for a late query renders its server components one time", async () => {
		const response = await fetch(`${base("layouts")}/once-late`, { headers: asBrowser });
		const shown = texts(await response.text());

		expect(response.status).toBe(200);
		// Why not `empty`: the layout's loader data is an iterator, and a second render of the
		// document finds it used up.
		expect(shown).toMatchObject({ once: "pear", slow: expect.stringMatching(/^server:\d+$/u) });
	});

	it("a page whose query misses its budget keeps its layout in the HTML, and the browser keeps the server's request", async () => {
		const html = await (await fetch(`${base("layouts")}/desk-late`, { headers: asBrowser })).text();
		const { shown, thrown } = await loaded("/desk-late");

		// The layout's own query answered in time, so the layout does not wait for the page's.
		expect(texts(html)).toMatchObject({
			where: expect.stringMatching(/^server:\d+$/u),
			"desk-loading": "Loading",
			// The server renders the page when its query answers, in the same response.
			slow: expect.stringMatching(/^server:\d+$/u),
		});
		expect(shown).toMatchObject({
			where: expect.stringMatching(/^server:\d+$/u),
			slow: expect.stringMatching(/^server:\d+$/u),
		});
		expect(thrown).toStrictEqual([]);
	});

	it.each([
		{ name: "a layout that declares queries", path: "/faulty", layout: "where" },
		{ name: "that layout, for a server page", path: "/spoiled", layout: "where" },
		{ name: "a layout whose imported `prefetch` has no value", path: "/ghosted", layout: "ghost" },
	])(
		"a page `prefetch` that throws under $name shows the page's error boundary in its layout",
		async ({ path, layout }) => {
			const { shown } = await loaded(path);

			// Why the layout: the error of a route's `prefetch` goes to the boundary of that route, and
			// the browser must not wait at a route that the server did not name.
			expect(shown).toMatchObject({ [layout]: expect.any(String), "page-error": "error" });
			expect(shown.faulty).toBeUndefined();
		},
	);

	it("the document holds the query that an async `prefetch` declares after a wait", async () => {
		const { shown, thrown } = await loaded("/deferred");

		// Why not `browser:1`: the server waits for the `prefetch`, so the document holds the data.
		expect(shown.where).toMatch(/^server:\d+$/u);
		expect(thrown).toStrictEqual([]);
	});

	it("a query that fails after its budget runs one time, and its page's error boundary shows", async () => {
		const { shown, result } = await loaded("/late-fails", async (page) =>
			page.evaluate(() => Reflect.get(globalThis, "brokenRuns") as unknown),
		);
		const handled: { message: string; url: string }[] = await (
			await fetch(`${base("layouts")}/handled`)
		).json();

		expect(shown).toMatchObject({ "outer-id": expect.any(String), "page-error": "error" });
		// Why one report: the page reads the failure of the request of `prefetch`, and starts no request.
		expect(
			handled.filter((entry) => entry.url.endsWith("/late-fails")).map((entry) => entry.message),
		).toStrictEqual([expect.stringMatching(/^broken server:\d+$/u)]);
		// The browser ran the query no time.
		expect(result).toBeUndefined();
	});

	it("a page that reads a query that fails after its budget, with no throw of its own, gets a 200", async () => {
		const response = await fetch(`${base("layouts")}/plain-fails`, { headers: asBrowser });
		const html = await response.text();
		const { shown, thrown, result } = await loaded("/plain-fails", async (page) => {
			await page.waitForFunction(
				() => document.querySelector("#plain-fails")?.textContent === "error",
			);
			return page.evaluate(() => Reflect.get(globalThis, "brokenRuns") as unknown);
		});

		// Why no error boundary: the reader decides. `useQuery` does not throw, and `useSuspenseQuery`
		// does (see the check above).
		expect(response.status).toBe(200);
		// Why `pending`: TanStack Query shows a failed query that it runs again on mount as pending.
		expect(texts(html)["plain-fails"]).toBe("pending");
		expect(shown["plain-fails"]).toBe("error");
		// The browser runs the query again, one time.
		expect(result).toBe(1);
		expect(thrown).toStrictEqual([]);
	});

	it("a layout and its page that declare one query run it one time for a document", async () => {
		/** The number of the query's run that a document shows. */
		const run = async (): Promise<number> => {
			const html = await (await fetch(`${base("layouts")}/twin`)).text();
			return Number(texts(html).where?.replace("server:", ""));
		};
		const first = await run();
		const second = await run();

		// Why: the browser's Query client sends one request for a key, and the server must too.
		expect(second - first).toBe(1);
	});

	it("a late query that ignores its signal ends with its request", async () => {
		// Why the built handler: the check aborts the request itself.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build's entry has this shape.
		const build = (await import(
			pathToFileURL(join(import.meta.dirname, "fixtures/layouts/build/server/rsc/index.js")).href
		)) as { default: { fetch: (request: globalThis.Request) => Promise<Response> } };
		const client = new AbortController();
		const response = await build.default.fetch(
			new globalThis.Request("http://app.example/stuck", {
				headers: asBrowser,
				signal: client.signal,
			}),
		);
		const reader = response.body?.getReader();
		// The shell goes out at the budget.
		await reader?.read();
		client.abort();
		const ended = (async (): Promise<string> => {
			try {
				while ((await reader?.read())?.done === false) {
					// The rest of the document.
				}
			} catch {
				// A body that fails has ended too.
			}
			return "ended";
		})();
		const outcome = await Promise.race([
			ended,
			new Promise<string>((resolve) => {
				setTimeout(resolve, 5000, "open");
			}),
		]);

		// Why: the query's promise would hold the response, and its memory, for 30 s after the client left.
		expect(outcome).toBe("ended");
	});

	it("a document for an action's error holds the data of its layout's query", async () => {
		const { shown, thrown } = await loaded("/acted", async (page) => {
			// Why `submit()`: it sends the form with no submit event, as a browser with no JS does.
			await Promise.all([
				page.waitForResponse((response) => response.request().method() === "POST"),
				page.evaluate(() => {
					document.querySelector("form")?.submit();
				}),
			]);
			// Why the element first: the load state is that of the first document until the next one commits.
			await page.waitForSelector("#page-error");
			await page.waitForLoadState("networkidle");
		});

		// Why not `browser:1`: the layout renders around the page's error boundary, so the document
		// holds the layout's data.
		expect(shown).toMatchObject({
			where: expect.stringMatching(/^server:\d+$/u),
			"page-error": "422",
		});
		expect(thrown).toStrictEqual([]);
	});

	it.each([
		{ name: "a client layout", path: "/profile" },
		{ name: "a server layout with a client component", path: "/roster" },
	])(
		"a prerendered page under $name that declares a query gets the data of each request",
		async ({ path }) => {
			const first = await fetch(`${base("layouts")}${path}`);
			const second = await fetch(`${base("layouts")}${path}`);
			const where = [texts(await first.text()).where, texts(await second.text()).where];
			const file = join(fixturesDirectory, "layouts", "build", "client", path, "index.html");

			// Why a shell and no static page: the HTML of the layout holds the data of its query, and a
			// static page would hold the data of the build.
			expect(first.headers.get("x-ebi")).toBe("ppr");
			expect(existsSync(file)).toBe(false);
			expect(where[0]).toMatch(/^server:\d+$/u);
			expect(where[1]).toMatch(/^server:\d+$/u);
			expect(where[1]).not.toBe(where[0]);
		},
	);

	it.each([
		{ name: "a client layout", path: "/profile" },
		{ name: "a server layout with a client component", path: "/roster" },
	])("the browser keeps the server's data of a query that $name declares", async ({ path }) => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("console", (message) => {
			if (message.type() === "error") {
				errors.push(message.text());
			}
		});
		page.on("pageerror", (error) => {
			errors.push(String(error));
		});
		await page.goto(`${base("layouts")}${path}`, { waitUntil: "networkidle" });
		const shown = await page.evaluate(() => ({
			where: document.querySelector("#where")?.textContent,
			still: document.querySelector("#still")?.textContent,
		}));
		await page.close();

		// Why not `browser:1`: the document holds the data, so the browser does not run the query again.
		expect(shown.where).toMatch(/^server:\d+$/u);
		expect(shown.still).toBe("still");
		expect(errors).toStrictEqual([]);
	});

	it("the document of a root layout whose query misses its budget waits for the query", async () => {
		// Why a browser's user agent: a document for a bot, such as Node's `fetch`, waits for each boundary.
		const response = await fetch(`${base("layouts")}/rooted`, {
			headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" },
		});
		const html = await response.text();

		// Why no fallback: the root layout waits, so each reader renders with the data.
		expect(html).not.toContain('id="late-loading"');
		expect(html).toMatch(/<b id="late-where">server:\d+<\/b>/u);
		// Why not `pending`: this reader has no wait of its own. The browser can have the answer
		// before it hydrates, and it would then render another text than the server's.
		expect(html).toMatch(/<b id="late-plain">server:\d+<\/b>/u);
		expect(html).toContain('<strong id="still">still</strong>');
	});

	it("a page that reads its late query with no wait of its own has the data in the server's HTML", async () => {
		const response = await fetch(`${base("layouts")}/plain-late`, { headers: asBrowser });
		const html = await response.text();
		const { shown, thrown } = await loaded("/plain-late");

		// Why not `pending`: the route waits for the server's request before it renders.
		expect(texts(html)["plain-late"]).toMatch(/^server:\d+$/u);
		expect(shown["plain-late"]).toMatch(/^server:\d+$/u);
		expect(thrown).toStrictEqual([]);
	});

	it("a new server runs a layout's late query one time for a document with invalid search params", async () => {
		// Why its own server: the router waits for the module of the page's error boundary before its
		// first commit only while the server has not loaded the module.
		const server = await serveFixture("layouts");
		const response = await fetch(`${server.url}/lagged?tab=none`, { headers: asBrowser });
		const html = await response.text();
		server.close();

		expect(response.status).toBe(400);
		// Why not `server:2`: a second run means that the render got a second Query client, which
		// holds no late query of the server's.
		expect(texts(html)["late-where"]).toBe("server:1");
	});

	it("a layout whose `prefetch` throws shows the layout's error boundary, not its page's", async () => {
		const response = await fetch(`${base("layouts")}/soured`, { headers: asBrowser });
		const shown = texts(await response.text());

		expect(response.status).toBe(500);
		expect(shown["layout-error"]).toBe("error");
		expect(shown["page-error"]).toBeUndefined();
	});

	it("a second error in a document for an action's error ends the request with a 500", async () => {
		const response = await fetch(`${base("layouts")}/soured`, {
			method: "POST",
			// Why the origin: the server refuses a post from another origin.
			headers: {
				...asBrowser,
				origin: base("layouts"),
				"content-type": "application/x-www-form-urlencoded",
			},
			body: "",
		});
		const shown = texts(await response.text());
		const next = await fetch(`${base("layouts")}/plain`);

		// Why not the page's `422`: the layout above the page does not render, because its `prefetch`
		// threw. Why no boundary of the layout: the server renders no document a second time for an
		// error after the first one.
		expect(response.status).toBe(500);
		expect(shown).toStrictEqual({});
		expect(next.status).toBe(200);
	});

	it("a page whose loader throws shows the loader's error, and its `prefetch` does not run", async () => {
		const response = await fetch(`${base("layouts")}/gone`, { headers: asBrowser });
		const shown = texts(await response.text());
		const handled: { message: string; url: string }[] = await (
			await fetch(`${base("layouts")}/handled`)
		).json();

		expect(response.status).toBe(404);
		// The layout above the page renders with the data of its own query.
		expect(shown).toMatchObject({ where: expect.any(String), "page-error": "404" });
		// Why no report: the page does not render, so the server does not call its `prefetch`, which
		// throws.
		expect(handled.filter((entry) => entry.url.endsWith("/gone"))).toStrictEqual([]);
	});

	it("a browser whose Query client is offline hydrates a document that waited for a late query", async () => {
		const { result, thrown } = await loaded("/bare-late?offline", async (page) =>
			page.evaluate(() => document.documentElement.dataset.live),
		);

		// Why: the browser resumes the server's request, which needs no network.
		expect(result).toBe("slow");
		expect(thrown).toStrictEqual([]);
	});

	it("a late query that never answers leaves its request to the garbage collector when the client leaves", () => {
		// Why its own process: the test runner keeps the values of a test in memory.
		const kept = execFileSync(
			process.execPath,
			[
				"--expose-gc",
				join(import.meta.dirname, "request-memory.ts"),
				"layouts",
				"/stuck",
				"3",
				"abort",
			],
			{ env: { ...process.env, NODE_ENV: "production" }, encoding: "utf8" },
		);

		// Why: the timer of the query's deadline kept the request for 30 s.
		expect(kept.trim()).toBe("0");
	});

	it("the document of a root layout whose late query fails is the root's error boundary, with a 500", async () => {
		const response = await fetch(`${base("layouts")}/sunk`, { headers: asBrowser });
		const html = await response.text();
		const { shown, thrown } = await loaded("/sunk");

		// Why a whole error document: the root waits for its late query, so no byte leaves before the
		// query fails. A query that passes its deadline fails in the same way.
		expect(response.status).toBe(500);
		expect(texts(html)).toMatchObject({ "root-error": "failed" });
		expect(html).toContain("</html>");
		expect(shown["root-error"]).toBe("failed");
		expect(thrown).toStrictEqual([]);
	});

	it("the server runs a root layout's late query one time for each document", async () => {
		/** The number of the query's run that a document shows. */
		const run = async (): Promise<number> => {
			const response = await fetch(`${base("layouts")}/rooted`, {
				headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" },
			});
			return Number(
				/id="late-where">server:(?<run>\d+)</u.exec(await response.text())?.groups?.run,
			);
		};
		const first = await run();
		const second = await run();

		// Why: the component that reads the query waits for the request of `prefetch`. A request of
		// its own would be a second run for each document.
		expect(second - first).toBe(1);
	});

	it("the browser keeps the server's request of a root layout's late query", async () => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("console", (message) => {
			if (message.type() === "error") {
				errors.push(message.text());
			}
		});
		page.on("pageerror", (error) => {
			errors.push(String(error));
		});
		await page.goto(`${base("layouts")}/rooted`, { waitUntil: "networkidle" });
		const where = await page.textContent("#late-where");
		await page.close();

		// Why not `browser:1`: the browser resumes the server's request, and starts none.
		expect(where).toMatch(/^server:\d+$/u);
		expect(errors).toStrictEqual([]);
	});

	it("a document holds the queries of each route of its page, layouts first", async () => {
		const html = await (await fetch(`${base("layouts")}/member`)).text();
		const sent = /sent\.push\((?<text>"[^<]*")\)<\/script>/u.exec(html)?.groups?.text ?? '"[]"';
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server wrote this JSON from its entries.
		const lists = JSON.parse(JSON.parse(sent) as string) as { key: string[]; ok: boolean }[][];

		// One list for each route that declares queries, and the page's script names the routes.
		expect(lists.map((entries) => entries.map((entry) => [entry.key, entry.ok]))).toStrictEqual([
			[[["where"], true]],
			[[["plain"], true]],
		]);
		expect(html).toContain(String.raw`\"queried\":[\"team\",\"member\"]`);
		expect(texts(html)).toMatchObject({
			where: expect.stringMatching(/^server:\d+$/u),
			member: "round",
		});
		// The page takes its layouts from the build, so the request renders no Flight.
		expect(html).not.toContain("__FLIGHT_DATA");
	});

	it.each([
		["`undefined` in place of the build's `null`", "?undef", "undefined"],
		["data", "?data", "real"],
	])("a layout whose loader returns %s renders for the request", async (_name, search, data) => {
		const response = await fetch(`${base("layouts")}/plain${search}`);
		const html = await response.text();

		expect(response.headers.get("x-ebi")).toBe("ppr");
		expect(html).not.toContain("__EBI_PAGE");
		expect(html).toContain("__FLIGHT_DATA");
		expect(texts(html)["loader-data"]).toBe(data);
	});

	it("a dynamic layout's shell goes out before its loader, which streams in after", async () => {
		const started = performance.now();
		const response = await fetch(`${base("layouts")}/gated`, {
			headers: { cookie: "user=ana", "user-agent": BROWSER },
		});
		const reader = response.body?.getReader();
		const first = await reader?.read();
		const firstByte = performance.now() - started;
		let html = new TextDecoder().decode(first?.value);
		for (let chunk = await reader?.read(); chunk?.done === false; chunk = await reader?.read()) {
			html += new TextDecoder().decode(chunk.value);
		}

		expect([response.headers.get("x-ebi"), response.headers.get("x-gated")]).toStrictEqual([
			"ppr",
			"1",
		]);
		// The gate's loader waits 400 ms; the shell must not.
		expect(firstByte).toBeLessThan(300);
		// The shell's head holds the build's title, and its body the gate's fallback; the user
		// streams in after.
		expect(html).toMatch(/<title>Gated<\/title>.*<\/head>.*id="gate-fallback".*id="user">ana</su);
		expect(html).toMatch(/Gated (?:<!-- -->)?at build/u);
	});

	it("a dynamic layout renders in the browser, on a document load and after a navigation", async () => {
		const context = await browser.newContext({ userAgent: BROWSER });
		await context.addCookies([{ name: "user", value: "ana", url: base("layouts") }]);
		const page = await context.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => {
			errors.push(String(error));
		});
		page.on("console", (message) => {
			if (message.type() === "error") {
				errors.push(message.text());
			}
		});
		await page.goto(`${base("layouts")}/gated`, { waitUntil: "networkidle" });
		const first = {
			user: await page.textContent("#user"),
			fallback: await page.locator("#gate-fallback").count(),
			// Above the gate, its data is hidden in the shell and after hydration alike.
			reader: await page.textContent("#gate-reader"),
		};
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/gated/client";
			link.id = "to-client";
			link.textContent = "client";
			document.body.append(link);
		});
		await page.click("#to-client");
		await page.waitForSelector("#gated-client:text('Client loaded')");

		expect(first).toStrictEqual({ user: "ana", fallback: 0, reader: "none" });
		await expect(page.textContent("#user")).resolves.toBe("ana");
		expect(errors).toStrictEqual([]);

		await context.close();
	});

	it("a dynamic layout's redirect after the shell is followed with JS and with no JS", async () => {
		const html = await (
			await fetch(`${base("layouts")}/gated`, { headers: { "user-agent": BROWSER } })
		).text();

		// The status went out with the shell; the stream carries the redirect.
		expect(html).toContain(
			'<noscript><meta http-equiv="refresh" content="0;url=/bare"/></noscript>',
		);

		for (const javaScriptEnabled of [true, false]) {
			const context = await browser.newContext({ javaScriptEnabled });
			const page = await context.newPage();
			await page.goto(`${base("layouts")}/gated`);
			await page.waitForURL(/\/bare$/u);

			expect({ javaScriptEnabled, path: new URL(page.url()).pathname }).toStrictEqual({
				javaScriptEnabled,
				path: "/bare",
			});

			await context.close();
		}
	});

	it("a dynamic layout's notFound() after the shell renders the 404 in place", async () => {
		const response = await fetch(`${base("layouts")}/gated?gone`, {
			headers: { cookie: "user=ana", "user-agent": BROWSER },
		});
		const html = await response.text();

		// The 200 went out with the shell, as for any PPR hole that fails.
		expect(response.status).toBe(200);
		// The gate's boundary renders in the hole, in the HTML and not only in the Flight data.
		expect(html).toMatch(/<p id="gate-error">404<\/p>/u);
		expect(html).not.toContain('id="user"');
	});

	it("a dynamic loader's redirect with a cookie fails on a navigation too, with no cookie", async () => {
		const response = await fetch(`${base("layouts")}/gated/_ebi?cookie&_ebi_key=gate`, {
			headers: { ...tabBuild("layouts"), cookie: "user=ana", "user-agent": BROWSER },
			redirect: "manual",
		});
		const body = await response.text();

		// Why: the document refuses the cookie after the shell, so a click must not set it either.
		expect(response.headers.getSetCookie()).toStrictEqual([]);
		expect(body).toContain('"id":"gate"');
		expect(body).toContain('"error":{"kind":"error"');
		expect(body).not.toContain("/bare");
	});

	it("a bot gets a dynamic layout's whole page, with its status, in the HTML", async () => {
		const bot = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
		const signedIn = await fetch(`${base("layouts")}/gated`, {
			headers: { cookie: "user=ana", "user-agent": bot },
		});
		const gone = await fetch(`${base("layouts")}/gated?gone`, {
			headers: { cookie: "user=ana", "user-agent": bot },
			redirect: "manual",
		});

		// Why a full render, not the shell: a bot reads the HTML, so it waits for the request's tags,
		// content, and status, and the build's shell holds the fallback in the hole's place.
		expect(signedIn.headers.get("x-ebi")).toBeNull();
		await expect(signedIn.text()).resolves.toMatch(/<title>Gated<\/title>.*id="user">ana</su);
		expect(gone.status).toBe(404);
	});

	/** A document for a browser, with its status and the mode that the server names. */
	async function documentOf(
		path: string,
		headers: Record<string, string> = {},
	): Promise<{ status: number; mode: string | null; html: string }> {
		const response = await fetch(`${base("layouts")}${path}`, {
			headers: { "user-agent": BROWSER, ...headers },
		});
		return {
			status: response.status,
			mode: response.headers.get("x-ebi"),
			html: await response.text(),
		};
	}

	it("a dynamic layout and its page that declare one query run it one time, after the shell", async () => {
		const first = await documentOf("/vault/twin");
		const second = await documentOf("/vault/twin");
		const { shown, thrown } = await loaded("/vault/twin", undefined, BROWSER);
		/** The number of the query's run that a reader shows. */
		const run = (text: string | undefined): number => Number(text?.replace("server:", ""));
		const runs = [first, second].map(({ html }) => texts(html));

		expect({ mode: first.mode, thrown }).toStrictEqual({ mode: "ppr", thrown: [] });
		// The shell holds the layout's fallback, and the request's data comes after it.
		expect(first.html).toMatch(/id="gate-fallback".*id="vault-where">server:\d+</su);
		// The layout and the page read the data of one run, in the server's HTML and in the browser.
		expect([runs[0]?.["vault-where"], shown["vault-where"]]).toStrictEqual([
			runs[0]?.where,
			shown.where,
		]);
		// Why: the browser's Query client sends one request for a key, and the server must too.
		expect(run(runs[1]?.where) - run(runs[0]?.where)).toBe(1);
		// The browser keeps the server's data, and starts no request.
		expect(shown.where).toMatch(/^server:\d+$/u);
	});

	it("a late query inside a dynamic layout renders on the server, after the shell", async () => {
		const { mode, html } = await documentOf("/vault/late");
		const { shown, thrown } = await loaded("/vault/late", undefined, BROWSER);

		expect(mode).toBe("ppr");
		// Why not `pending`: the page waits for the server's request inside the hole, so the server
		// and the browser render the same result.
		expect(html).toMatch(/id="gate-fallback".*id="plain-late">server:\d+</su);
		// Why not `browser:1`: the browser resumes the server's request, and starts none. It keeps
		// the data of the layout's query too.
		expect(shown["plain-late"]).toMatch(/^server:\d+$/u);
		expect(shown["vault-where"]).toMatch(/^server:\d+$/u);
		expect(thrown).toStrictEqual([]);
	});

	it("a layout above a dynamic layout waits for its own query of the request", async () => {
		const first = await documentOf("/crypt");
		const second = await documentOf("/crypt");
		const { shown, thrown } = await loaded("/crypt", undefined, BROWSER);
		const runs = [first, second].map(({ html }) => texts(html));

		expect({ mode: first.mode, thrown }).toStrictEqual({ mode: "ppr", thrown: [] });
		expect(runs[0]?.where).toMatch(/^server:\d+$/u);
		// The `dynamic` layout under it reads the same data, in the server's HTML and in the browser.
		expect([runs[0]?.["vault-where"], shown["vault-where"]]).toStrictEqual([
			runs[0]?.where,
			shown.where,
		]);
		// The data is of each request, not of the build.
		expect(runs[1]?.where).not.toBe(runs[0]?.where);
		// Why not `browser:1`: the document holds the layout's data, so the browser starts no request.
		expect(shown.where).toMatch(/^server:\d+$/u);
	});

	/** The data of the query that the page under the gate declares, in a document. */
	const PAGE_DATA = /shape\W+round/u;

	/** What the gate's loader and the queries under it wrote on the server. */
	async function gateState(): Promise<{
		gateLoads: number;
		heldQuery: string | null;
		heldRuns: number;
	}> {
		const response = await fetch(`${base("layouts")}/gate-state`);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fixture's route writes this JSON.
		return (await response.json()) as {
			gateLoads: number;
			heldQuery: string | null;
			heldRuns: number;
		};
	}

	it.each([
		["redirects", { path: "/gated/ward", headers: {}, expected: { status: 200, mode: "ppr" } }],
		[
			"fails",
			{
				path: "/gated/ward?gone",
				headers: { cookie: "user=ana" },
				expected: { status: 200, mode: "ppr" },
			},
		],
		[
			"fails, in a document for a bot",
			{
				path: "/gated/ward?gone",
				headers: {
					cookie: "user=ana",
					"user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)",
				},
				expected: { status: 404, mode: null },
			},
		],
	])(
		"a dynamic layout that %s sends no query data of the routes under it",
		async (_name, { path, headers, expected }) => {
			const { html, ...answer } = await documentOf(path, headers);

			expect(answer).toStrictEqual(expected);
			// Why: the gate refused the visitor, so the document must hold no data of the layout's
			// query or of the page's query.
			expect(html).not.toContain("ward-data:");
			expect(html).not.toMatch(PAGE_DATA);
		},
	);

	it("a dynamic layout that renders sends the query data of the routes under it, with no wait for its loader", async () => {
		const { gateLoads: before } = await gateState();
		const { html } = await documentOf("/gated/ward", { cookie: "user=ana" });
		const context = await browser.newContext({ userAgent: BROWSER });
		await context.addCookies([{ name: "user", value: "ana", url: base("layouts") }]);
		const page = await context.newPage();
		const thrown: string[] = [];
		page.on("pageerror", (error) => {
			thrown.push(String(error));
		});
		await page.goto(`${base("layouts")}/gated/ward`, { waitUntil: "networkidle" });
		const shown = await page.textContent("#ward");
		await context.close();

		// Why not `before + 1`: the query started before the gate's loader ended.
		expect(texts(html).ward).toBe(`ward-data:${String(before)}`);
		expect(html).toMatch(PAGE_DATA);
		// Why not `browser`: the document holds the data, so the browser starts no request.
		expect(shown).toMatch(/^ward-data:\d+$/u);
		expect(thrown).toStrictEqual([]);
	});

	it("a late query under a dynamic layout that redirects ends with the layout's loader, and so does the document", async () => {
		const started = performance.now();
		const { html } = await documentOf("/gated/ward/held");
		const tookMs = performance.now() - started;

		// Why 5 s: the query never answers by itself, and its deadline is 30 s after its budget.
		expect(tookMs).toBeLessThan(5000);
		await expect(gateState()).resolves.toMatchObject({ heldQuery: "aborted" });
		expect(html).not.toContain("ward-data:");
	});

	it("a late query under a dynamic layout whose component refuses at render time ends at once", async () => {
		const { heldRuns: before } = await gateState();
		const started = performance.now();
		const { html, ...answer } = await documentOf("/gated/ward/held?render-gone", {
			cookie: "user=ana",
		});
		const tookMs = performance.now() - started;
		const handled: { url: string }[] = await (await fetch(`${base("layouts")}/handled`)).json();

		// Why 200: the shell went out before the gate's component refused.
		expect(answer).toStrictEqual({ status: 200, mode: "ppr" });
		// Why 5 s: the query never answers by itself, and its deadline is 30 s after its budget.
		expect(tookMs).toBeLessThan(5000);
		await expect(gateState()).resolves.toMatchObject({
			heldRuns: before + 1,
			heldQuery: "aborted",
		});
		expect(html).not.toContain("the held query ended");
		// Why: the refusal and the end of the query are no error of the server.
		expect(handled.filter(({ url }) => url.includes("render-gone"))).toStrictEqual([]);
	});

	it("a query that ends after a dynamic layout's component refused is not in the document", async () => {
		const shown = await documentOf("/gated/ward/slow", { cookie: "user=ana" });
		const refused = await documentOf("/gated/ward/slow?render-gone", { cookie: "user=ana" });

		expect(shown.html).toContain("after-gate-data");
		expect(refused.html).not.toContain("after-gate-data");
		expect({ status: refused.status, mode: refused.mode }).toStrictEqual({
			status: 200,
			mode: "ppr",
		});
	});

	it("a document's queries start before its loaders end", async () => {
		const { html, ...answer } = await documentOf("/beside");

		// Why no `mode`: the page is not prerendered, so each request renders it whole.
		expect(answer).toStrictEqual({ status: 200, mode: null });
		expect(texts(html).beside).toBe("started:beside");
	});

	it.each([
		["redirects", { path: "/gated/ward/held", cookie: "" }],
		["fails", { path: "/gated/ward/held?gone", cookie: "user=ana" }],
	])(
		"a late query under a layout that %s ends with the layout's loader, in a document for a bot",
		async (_name, { path, cookie }) => {
			const { heldRuns: before } = await gateState();
			const started = performance.now();
			const { html } = await documentOf(path, {
				cookie,
				"user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)",
			});
			const tookMs = performance.now() - started;

			expect(tookMs).toBeLessThan(5000);
			// Why the run: the query started with the gate's loader, so the gate must end it.
			await expect(gateState()).resolves.toMatchObject({
				heldRuns: before + 1,
				heldQuery: "aborted",
			});
			expect(html).not.toContain("ward-data:");
		},
	);
});

describe("held", () => {
	/** The second page of the held layout, once it is on screen. */
	const PAGE_TWO = '#held-page[data-page="two"]';

	/**
	 * True while the island's server element is on screen and has not hydrated. Why: a check must not
	 * pass on an island whose gate did not hold, or whose element React removed.
	 */
	async function isHeld(page: Page, selector: string): Promise<boolean> {
		const held = page.locator(`${selector}:not([data-hydrated])`);
		return (await held.count()) === 1 && (await held.isVisible());
	}

	/**
	 * Waits until `selector` is on screen, or 2 s, and returns whether it is. Why not only the commit:
	 * React 19.3 commits a navigation around a boundary that waits to hydrate because of a bug in its
	 * bailout (#76). Once React fixes it, the navigation waits for the island, and the check goes on.
	 */
	async function commitOrWait(page: Page, selector: string): Promise<boolean> {
		return page
			.waitForSelector(selector, { timeout: 2000 })
			.then(() => true)
			.catch(() => false);
	}

	// #76: a navigation starts while an island's Suspense boundary waits to hydrate. The island must
	// hydrate after it, keep its DOM and typed input, and show the new page.
	it.each(["cold", "prefetched"])(
		"a %s navigation before an island hydrates keeps its typed input",
		async (row) => {
			const { page, requests, errors, open } = await openHeld("/held/one", ["plain", "url"]);
			await page.fill("#note", "plain");
			await page.fill("#url-note", "url");
			await keepNode(page, "#note");
			await keepNode(page, "#url-note");
			const payloads = (paths: string[]): number =>
				paths.filter((path) => PAYLOAD.test(path)).length;
			const hovered = await requestsDuring(requests, async () => {
				if (row === "prefetched") {
					await hover(page, "/held/two");
				}
			});
			const clicked = await requestsDuring(requests, async () => {
				// A real click also moves focus out of the input, an event inside the boundary.
				await page.click('a[href="/held/two"]');
				await commitOrWait(page, PAGE_TWO);
			});
			const held = [await isHeld(page, "#note"), await isHeld(page, "#url-note")];
			await open("plain");
			await open("url");
			await page.waitForSelector(PAGE_TWO);
			await page.waitForSelector("#note[data-hydrated]");
			await page.waitForSelector("label:text('Note for /held/two') #url-note[data-hydrated]");

			expect({
				payloads: [payloads(hovered), payloads(clicked)],
				held,
				values: [await page.inputValue("#note"), await page.inputValue("#url-note")],
				sameNodes: [await isSameNode(page, "#note"), await isSameNode(page, "#url-note")],
				errors,
			}).toStrictEqual({
				payloads: row === "cold" ? [0, 1] : [1, 0],
				held: [true, true],
				values: ["plain", "url"],
				sameNodes: [true, true],
				errors: [],
			});

			await page.close();
		},
	);

	it("a click cancels its link's intent timer, so a slow page loads one time", async () => {
		const { page, requests } = await openHeld("/held/one", []);
		await page.route(
			(url) => PAYLOAD.test(url.pathname),
			async (route) => {
				await new Promise((resolve) => {
					setTimeout(resolve, 150);
				});
				await route.continue();
			},
		);
		const during = await requestsDuring(requests, async () => {
			// A real click moves the pointer onto the link first, which starts its intent timer.
			await page.click('a[href="/held/two"]');
			await page.waitForSelector(PAGE_TWO);
		});

		expect(during.filter((path) => PAYLOAD.test(path))).toHaveLength(1);

		await page.close();
	});

	// Why the owner row loses its input: the owner reads `useNavigation()`, and the loading state is
	// urgent, so React renders the owner's island that has not hydrated again in the browser.
	it.each([
		{
			name: "a client component's own boundary",
			gate: "client",
			input: "#client-note",
			kept: true,
		},
		{
			name: "a boundary beside the navigation state",
			gate: "sibling",
			input: "#sibling-note",
			kept: true,
		},
		{
			name: "a boundary whose owner shows the navigation state",
			gate: "nav",
			input: "#nav-note",
			kept: false,
		},
	])("a navigation before $name hydrates: input kept is $kept", async ({ gate, input, kept }) => {
		const { page, open } = await openHeld("/held/one", [gate]);
		await page.fill(input, "typed");
		await keepNode(page, input);
		await coldClick(page, "/held/two");
		await commitOrWait(page, PAGE_TWO);
		const held = await isHeld(page, input);
		await open(gate);
		await page.waitForSelector(PAGE_TWO);
		await page.waitForSelector(`${input}[data-hydrated]`);
		await page.waitForSelector("#navigation:text('idle')");

		expect({
			held,
			value: await page.inputValue(input),
			sameNode: await isSameNode(page, input),
		}).toStrictEqual({ held: kept, value: kept ? "typed" : "", sameNode: kept });

		await page.close();
	});

	// Accepted (#76): when the outer island moves to the current page before the inner island
	// hydrates, React renders the inner island again in the browser. The guide says so.
	it("an island inside a late island loses its input when the outer island moves to the new page first", async () => {
		const { page, errors, open } = await openHeld("/held/one", ["nested-outer", "nested-inner"]);
		await page.fill("#nested-note", "draft");
		await keepNode(page, "#nested-note");
		await coldClick(page, "/held/two");
		await commitOrWait(page, PAGE_TWO);
		const held = await isHeld(page, "#nested-note");
		await open("nested-outer");
		// The outer island hydrated and moved to page two; the inner one is still held.
		await page.waitForSelector("#nested-path[data-hydrated]");
		await page.waitForSelector("#nested-path:text('/held/two')");
		const between = await isHeld(page, "#nested-note");
		await open("nested-inner");
		await page.waitForSelector(PAGE_TWO);
		await page.waitForSelector("#nested-path:text('/held/two')");
		await page.waitForSelector("#nested-note[data-hydrated]");

		expect({
			held: [held, between],
			value: await page.inputValue("#nested-note"),
			sameNode: await isSameNode(page, "#nested-note"),
			fallback: await page.locator("#nested-wait").count(),
			errors,
		}).toStrictEqual({
			held: [true, false],
			value: "",
			sameNode: false,
			fallback: 0,
			errors: [],
		});

		await page.close();
	});

	/**
	 * Records whether the idle page's placeholder or the layout's fallback ever shows. Why an observer:
	 * either can show for one frame only.
	 */
	async function watchIdleWait(page: Page): Promise<void> {
		await page.evaluate(() => {
			const seen = { placeholder: false, fallback: false };
			new MutationObserver(() => {
				seen.placeholder ||= document.querySelector("#idle-placeholder") != null;
				seen.fallback ||= document.querySelector("#held-loading") != null;
			}).observe(document.body, { childList: true, subtree: true });
			Object.assign(globalThis, { ebiSeen: seen });
		});
	}

	/** What the visitor sees while the idle page waits for its data. */
	async function idleWaitState(page: Page): Promise<unknown> {
		return page.evaluate(() => ({
			...(Reflect.get(globalThis, "ebiSeen") as { placeholder: boolean; fallback: boolean }),
			pageOne: document.querySelector('#held-page[data-page="one"]') != null,
			navigation: document.querySelector("#navigation")?.textContent,
		}));
	}

	// #98: the next page renders with `idle` in its own transition. A page that waits for `idle`
	// suspends there, so the old page stays, beside a `loading` indicator.
	it("a page that reads its data once the navigation is idle keeps the old page while it waits", async () => {
		const { page, requests, errors, open } = await openHeld("/held/one", ["idle-data"]);
		await watchIdleWait(page);
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/held/idlewait");
			// Why: the check must see the page's own render reach its held read, not a slow payload.
			await page.waitForFunction(() => Reflect.get(globalThis, "ebiRead:idle-data") === true);
			await page.waitForTimeout(200);
		});
		const state = await idleWaitState(page);
		await open("idle-data");
		await page.waitForSelector("#idle-ready");

		expect({
			during: during.filter((path) => PAYLOAD.test(path)).length,
			state,
			errors,
		}).toStrictEqual({
			during: 1,
			state: { placeholder: false, fallback: false, pageOne: true, navigation: "loading" },
			errors: [],
		});

		await page.close();
	});

	// #98: a newer click replaces a navigation whose page waits for `idle`. That page must not commit
	// with the newer `loading` state while the newer page loads.
	it("a click during a page's wait for idle keeps the old page until the newer page is ready", async () => {
		const { page, errors, open } = await openHeld("/held/one", ["idle-data"]);
		await watchIdleWait(page);
		let answer = (): void => {};
		const answered = new Promise<void>((resolve) => {
			answer = resolve;
		});
		await coldClick(page, "/held/idlewait");
		await page.waitForFunction(() => Reflect.get(globalThis, "ebiRead:idle-data") === true);
		await page.route(
			(url) => url.pathname === "/held/two/_ebi",
			async (route) => {
				await answered;
				await route.continue();
			},
		);
		await coldClick(page, "/held/two");
		await page.waitForTimeout(300);
		const state = await idleWaitState(page);
		answer();
		await page.waitForSelector(PAGE_TWO);
		await open("idle-data");

		expect({ state, errors }).toStrictEqual({
			state: { placeholder: false, fallback: false, pageOne: true, navigation: "loading" },
			errors: [],
		});

		await page.close();
	});

	it("a held POST shows submitting while an island waits to hydrate, and a second click sends nothing", async () => {
		const { page, errors, open } = await openHeld("/held/one", ["save"]);
		const posts: string[] = [];
		page.on("request", (request) => {
			if (request.method() === "POST") {
				posts.push(new URL(request.url()).pathname);
			}
		});
		let answer = (): void => {};
		const answered = new Promise<void>((resolve) => {
			answer = resolve;
		});
		await page.route(
			(url) => url.pathname === "/held/one",
			async (route) => {
				if (route.request().method() === "POST") {
					await answered;
				}
				await route.continue();
			},
		);
		await page.click("#save");
		await page.waitForSelector("#save-state:text('submitting')");
		const disabled = await page.isDisabled("#save");
		await page.click("#save", { force: true });
		answer();
		await open("save");
		await page.waitForSelector("#save-state:text('idle')");

		expect({ disabled, posts, errors }).toStrictEqual({
			disabled: true,
			posts: ["/held/one"],
			errors: [],
		});

		await page.close();
	});

	it("a fetcher's form that hydrates after a navigation keeps its input", async () => {
		const { page, errors, open } = await openHeld("/held/one", ["form"]);
		await page.fill("#fetcher-note", "kept");
		await keepNode(page, "#fetcher-note");
		await coldClick(page, "/held/two");
		await commitOrWait(page, PAGE_TWO);
		const held = await isHeld(page, "#fetcher-note");
		await open("form");
		await page.waitForSelector(PAGE_TWO);
		await page.waitForSelector("#fetcher-note[data-hydrated]");
		// Why a wait: a remount would come in a later render than the hydration.
		await page.evaluate(async () => {
			await new Promise((resolve) => {
				setTimeout(resolve, 100);
			});
		});

		expect({
			held,
			value: await page.inputValue("#fetcher-note"),
			sameNode: await isSameNode(page, "#fetcher-note"),
			errors,
		}).toStrictEqual({ held: true, value: "kept", sameNode: true, errors: [] });

		await page.close();
	});

	it("a route guard that hydrates after a navigation reads the new page, not the old one", async () => {
		const { page, requests, errors, open } = await openHeld("/held/one", ["guard"]);
		await coldClick(page, "/held/two");
		const committed = await commitOrWait(page, PAGE_TWO);
		const held = await isHeld(page, "#guard-note");
		await open("guard");
		await page.waitForSelector("#guard-note[data-hydrated]");
		await page.waitForLoadState("networkidle");
		// Why: when React holds the navigation until the guard hydrates, the guard sees page one, and
		// its redirect is right.
		const expected = committed ? "two" : "three";
		await page.waitForSelector(`#held-page[data-page="${expected}"]`);

		expect({
			held,
			path: new URL(page.url()).pathname,
			third: requests.some((path) => path.includes("three")),
			errors,
		}).toStrictEqual({
			held: true,
			path: `/held/${expected}`,
			third: !committed,
			errors: [],
		});

		await page.close();
	});

	it("a guard that arms after it hydrates late decides with the new page", async () => {
		const { page, requests, errors, open } = await openHeld("/held/one", ["armed-guard"]);
		await coldClick(page, "/held/two");
		const committed = await commitOrWait(page, PAGE_TWO);
		await open("armed-guard");
		await page.waitForLoadState("networkidle");
		// Why: when React holds the navigation until the guard hydrates, the guard sees page one.
		const expected = committed ? "two" : "three";
		await page.waitForSelector(`#held-page[data-page="${expected}"]`);

		expect({
			path: new URL(page.url()).pathname,
			third: requests.some((path) => path.includes("three")),
			errors,
		}).toStrictEqual({ path: `/held/${expected}`, third: !committed, errors: [] });

		await page.close();
	});

	it("a submit from the next page's layout effect stays submitting after that page commits", async () => {
		const { page, errors } = await openHeld("/held/one", []);
		let answer = (): void => {};
		const answered = new Promise<void>((resolve) => {
			answer = resolve;
		});
		await page.route(
			(url) => url.pathname === "/held/one",
			async (route) => {
				if (route.request().method() === "POST") {
					await answered;
				}
				await route.continue();
			},
		);
		await coldClick(page, "/held/autosave");
		await page.waitForSelector('#held-page[data-page="autosave"]');
		await page.waitForSelector("#save-state:text('submitting')");
		// Why a wait: a stale settle would come in the commit's layout effect, or just after it.
		await page.evaluate(async () => {
			await new Promise((resolve) => {
				setTimeout(resolve, 100);
			});
		});
		const during = await page.textContent("#save-state");
		answer();
		await page.waitForSelector("#save-state:text('idle')");

		expect({ during, errors }).toStrictEqual({ during: "submitting", errors: [] });

		await page.close();
	});

	it("setParams with the params object that it read keeps a late island's input", async () => {
		const { page, errors, open } = await openHeld("/held/one?tab=old", ["query"]);
		await page.fill("#query-note", "kept");
		await keepNode(page, "#query-note");
		await page.click("#mutate");
		await commitOrWait(page, '#current[data-path="/held/one?tab=new"]');
		const held = await isHeld(page, "#query-note");
		await open("query");
		await page.waitForSelector("#tab:text('new')");
		await page.waitForSelector('#current[data-path="/held/one?tab=new"]');
		await page.waitForSelector("#query-note[data-hydrated]");

		expect({
			held,
			value: await page.inputValue("#query-note"),
			sameNode: await isSameNode(page, "#query-note"),
			errors,
		}).toStrictEqual({ held: true, value: "kept", sameNode: true, errors: [] });

		await page.close();
	});

	// Accepted: the island's HTML came from page one, so it hydrates with page one's data first.
	it("an island that hydrates after a navigation waits for its first page's data, then shows the new page", async () => {
		const { page, errors, open } = await openHeld("/held/one", ["data", "data-one"]);
		await keepNode(page, "#activate");
		await coldClick(page, "/held/two");
		await commitOrWait(page, PAGE_TWO);
		// The island's code is ready; page one's data is not.
		await open("data");
		await page.evaluate(async () => {
			await new Promise((resolve) => {
				setTimeout(resolve, 100);
			});
		});
		const waiting = await isHeld(page, "#activate");
		await open("data-one");
		await page.waitForSelector("#activate:text('Activate on two')");
		await page.click("#activate");

		expect({
			waiting,
			sameNode: await isSameNode(page, "#activate"),
			clicks: await page.textContent("#clicks"),
			errors,
		}).toStrictEqual({ waiting: true, sameNode: true, clicks: "1", errors: [] });

		await page.close();
	});

	it("a panel that opens during a navigation shows the page on screen, not the next one", async () => {
		const { page, errors, open } = await openHeld("/held/one", ["late"]);
		// The late page's render waits on its gate, so the navigation stays pending. A client route
		// needs no request, so the address bar changes only when the page commits.
		await coldClick(page, "/late");
		await page.evaluate(async () => {
			await new Promise((resolve) => {
				setTimeout(resolve, 100);
			});
		});
		await page.click("#open-panel");
		await page.waitForSelector("#panel");
		const during = {
			panel: await page.textContent("#panel"),
			layout: await page.textContent("#current"),
			page: await page.getAttribute("#held-page", "data-page"),
		};
		await open("late");
		await page.waitForSelector('#held-page[data-page="late"]');

		expect({ during, after: await page.textContent("#panel"), errors }).toStrictEqual({
			during: { panel: "/held/one", layout: "/held/one", page: "one" },
			after: "/late",
			errors: [],
		});

		await page.close();
	});

	it("a prefetched click keeps the old page while the target suspends on an undeclared value", async () => {
		// Why: the router cannot know that a component of the next page suspends on a value that the
		// route did not declare, here the page's own `use()`. A commit in the click's task (`flushSync`,
		// or a transition that React renders as it renders one of a `popstate` event) shows the
		// layout's fallback in place of the old page.
		const { page, requests, errors, open } = await openHeld("/held/one", ["idle-data"]);
		// Why a server page: the hover loads its payload, so the click takes the page from the hover.
		const hovered = await requestsDuring(requests, async () => {
			await hover(page, "/held/idlewait");
		});
		// Why an observer: the fallback can show for one frame only. Why visibility: React hides the old
		// page with a style and keeps its nodes, and a fallback can be in the DOM with no box.
		await page.evaluate(() => {
			const seen = { fallback: false, hidden: false };
			new MutationObserver(() => {
				seen.fallback ||= document.querySelector("#held-loading")?.checkVisibility() === true;
				seen.hidden ||=
					document.querySelector('#held-page[data-page="idlewait"]') == null &&
					document.querySelector('#held-page[data-page="one"]')?.checkVisibility() !== true;
			}).observe(document.body, { childList: true, subtree: true, attributes: true });
			Object.assign(globalThis, { ebiFlash: seen });
		});
		let layout: string | null = null;
		const clicked = await requestsDuring(requests, async () => {
			await page.click('a[href="/held/idlewait"]');
			// Why the mark: the page's own render must reach its held read.
			await page.waitForFunction(() => Reflect.get(globalThis, "ebiRead:idle-data") === true);
			// Why two frames: the browser draws what that render committed, if anything, while the page waits.
			await page.evaluate(async () => {
				await new Promise((resolve) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(resolve);
					});
				});
			});
			layout = await page.textContent("#current");
			await open("idle-data");
			await page.waitForSelector("#idle-ready");
		});
		const seen = await page.evaluate(() => Reflect.get(globalThis, "ebiFlash") as unknown);

		expect({
			// Why no query: it names the segment that the request asks for.
			hovered: hovered.filter((path) => PAYLOAD.test(path)).map((path) => path.split("?")[0]),
			clicked,
			layout,
			seen,
			after: await page.textContent("#current"),
			errors,
		}).toStrictEqual({
			hovered: ["/held/idlewait/_ebi"],
			clicked: [],
			layout: "/held/one",
			seen: { fallback: false, hidden: false },
			after: "/held/idlewait",
			errors: [],
		});

		await page.close();
	});

	it("a panel that waits on the old page's data shows the new page after a navigation", async () => {
		// Page one's data for the panel never comes.
		const { page, errors } = await openHeld("/held/one", ["panel-one"]);
		await page.click("#open-panel");
		await page.waitForSelector("#panel-wait");
		await coldClick(page, "/held/two");
		await page.waitForSelector(PAGE_TWO);
		await page.waitForSelector("#panel:text('/held/two')");

		expect(errors).toStrictEqual([]);

		await page.close();
	});
});

describe("errors", () => {
	/** A document load of the errors fixture: its status, and the text of an element. */
	async function load(
		path: string,
	): Promise<{ status: number; html: string; location: string | null }> {
		const response = await fetch(base("errors") + path, { redirect: "manual" });
		return {
			status: response.status,
			html: await response.text(),
			location: response.headers.get("location"),
		};
	}

	it("a prerendered page whose loader fails stops the build", async () => {
		const root = join(fixturesDirectory, ".prerender-fail");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "errors"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const routesFile = join(root, "routes.ts");
		writeFileSync(
			routesFile,
			readFileSync(routesFile, "utf8").replace(
				'import("./app/broken.tsx") }',
				'import("./app/broken.tsx"), prerender: true }',
			),
		);
		try {
			await expect(buildFixture(".prerender-fail")).rejects.toThrow("EBI_PRERENDER_ROUTE_ERROR");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("a prerendered page whose loader redirects stops the build with the route and target", async () => {
		const root = join(fixturesDirectory, ".prerender-redirect");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "errors"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const routesFile = join(root, "routes.ts");
		writeFileSync(
			routesFile,
			readFileSync(routesFile, "utf8").replace(
				'import("./app/old.tsx") }',
				'import("./app/old.tsx"), prerender: true }',
			),
		);
		try {
			await expect(buildFixture(".prerender-redirect")).rejects.toThrow(
				/EBI_PRERENDER_ROUTE_ERROR[\s\S]*route `old` redirected to `\/docs` at build time/u,
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("a route table with two routes of one id stops the build", async () => {
		const root = join(fixturesDirectory, ".routes-fail");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "errors"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const routesFile = join(root, "routes.ts");
		writeFileSync(
			routesFile,
			readFileSync(routesFile, "utf8").replace('route("own", ', 'route("index", '),
		);
		try {
			await expect(buildFixture(".routes-fail")).rejects.toThrow("EBI_ROUTE_DUPLICATE_ID");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("the React Compiler in the rsc environment stops the build and the dev transform", async () => {
		const root = join(fixturesDirectory, ".compiler-fail");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "errors"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		// A stand-in for the compiler: it adds the runtime import to the files it names. Why at the end: a
		// directive such as "use client" must stay first.
		writeFileSync(
			join(root, "compiler.js"),
			`export const compiler = (files, runtime = "react/compiler-runtime") => ({
	name: "compiler",
	transform: (code, id) =>
		new RegExp(\`/app/(\${files})\\\\.tsx$\`, "u").test(id) ? \`\${code}\\nimport { c } from "\${runtime}";\\nvoid c;\\n\` : null,
});
`,
		);
		const configFile = join(root, "vite.config.js");
		const config = readFileSync(configFile, "utf8");
		const withCompiler = (options: string, extra = ""): void => {
			writeFileSync(
				configFile,
				`import { compiler } from "./compiler.js";\n${config.replace("plugins: [", `${extra}plugins: [compiler(${options}), `)}`,
			);
		};
		const edit = (file: string, change: (text: string) => string): void => {
			writeFileSync(join(root, "app", file), change(readFileSync(join(root, "app", file), "utf8")));
		};
		const runtime = fileURLToPath(import.meta.resolve("react/compiler-runtime"));
		try {
			// Compiler targets 17 and 18 import `react-compiler-runtime`. Why an alias: it hides the
			// import from a resolver.
			withCompiler(
				'"docs", "react-compiler-runtime"',
				`resolve: { alias: { "react-compiler-runtime": ${JSON.stringify(runtime)} } }, `,
			);

			await expect(buildFixture(".compiler-fail")).rejects.toThrow(
				/EBI_COMPILER_IN_RSC.*app\/docs\.tsx/u,
			);

			// Why dev: it rewrites the import to a file URL before the last plugins see it. The runtime's
			// name as text is not an import.
			withCompiler('"docs"');
			edit("index.tsx", (text) => text.replace(">Docs<", "><code>react/compiler-runtime</code><"));
			const server = await createViteServer({
				root,
				logLevel: "silent",
				server: { middlewareMode: true },
			});
			try {
				await expect(server.environments.rsc?.transformRequest("/app/docs.tsx")).rejects.toThrow(
					/EBI_COMPILER_IN_RSC.*app\/docs\.tsx/u,
				);
				await expect(
					server.environments.rsc?.transformRequest("/app/index.tsx"),
				).resolves.toMatchObject({ code: expect.stringContaining("react/compiler-runtime") });
			} finally {
				await server.close();
			}

			// A module that imports the runtime in its own file shipped compiled, as a linked package does.
			// A compiled "use client" module becomes a reference in rsc, which is safe to render.
			edit(
				"docs.tsx",
				(text) =>
					`${text}\nimport { c as shipped } from "react/compiler-runtime";\nvoid shipped;\n`,
			);
			withCompiler('"docs|boundaries"');

			await expect(buildFixture(".compiler-fail")).resolves.toBeUndefined();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	/** The outcome of a build with no error. */
	const BUILT = "the build passed";
	/** A dynamic hole for the build-value pages: it reads the params, which a hole may do. */
	const buildValueHole = `import { Suspense } from "react";
import { dynamic } from "../../../../dist/server/index.js";
async function Hole({ params }) {
	await dynamic();
	return <p>hole {JSON.stringify(params)}</p>;
}`;
	/**
	 * Builds a copy of the errors fixture with more routes, and gives the outcome to `check`: the
	 * error of the build as text, or `BUILT`. Why a directory for each case: Node keeps the first
	 * module that it loads from a file path, so a second build in one directory would run the rsc
	 * entry of the first.
	 */
	async function buildValueFixture(
		{
			directory,
			routes,
			files,
		}: { directory: string; routes: string; files: Record<string, string> },
		check: (outcome: string, root: string) => void,
	): Promise<void> {
		const root = join(fixturesDirectory, directory);
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "errors"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		for (const [name, source] of Object.entries(files)) {
			writeFileSync(join(root, "app", name), source);
		}
		const routesFile = join(root, "routes.ts");
		writeFileSync(
			routesFile,
			readFileSync(routesFile, "utf8")
				.replace("{ layout, route }", "{ layout, resource, route }")
				.replace('layout("docs", ', `${routes}\n\t\tlayout("docs", `),
		);
		try {
			check(await buildFixture(directory).then(() => BUILT, String), root);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}
	const buildValueRoute = (path: string): string =>
		`route("build-value", "${path}", { server: () => import("./app/build-value.tsx"), prerender: true }),`;

	it.each([
		{
			// Why the catch: the build must stop also when the app handles the error of the read.
			name: "a loader that reads a param stops the build",
			directory: ".build-value-loader",
			code: "EBI_PRERENDER_PARAMS_LOADER",
			routes: buildValueRoute("/items/:id"),
			files: {
				"build-value.tsx": `export function loader({ params }) {
	try {
		return params.id;
	} catch {
		return new Response(null, { status: 404 });
	}
}
export default function Item({ loaderData }) {
	return <h1>Item {loaderData}</h1>;
}`,
			},
		},
		{
			name: "a shell that holds a param stops the build",
			directory: ".build-value-shell",
			code: "EBI_PRERENDER_PARAMS_LOADER",
			routes: buildValueRoute("/items/:id"),
			files: {
				"build-value.tsx": `${buildValueHole}
export default function Item({ params }) {
	return (
		<Suspense fallback={<h1>Item {params.id}</h1>}>
			<Hole params={params} />
		</Suspense>
	);
}`,
			},
		},
		{
			name: "a shell that holds a splat stops the build",
			directory: ".build-value-splat",
			code: "EBI_PRERENDER_PARAMS_LOADER",
			routes: buildValueRoute("/files/*"),
			files: {
				"build-value.tsx": `${buildValueHole}
export default function File({ params }) {
	return (
		<Suspense fallback={<h1>File {params["*"]}</h1>}>
			<Hole params={params} />
		</Suspense>
	);
}`,
			},
		},
		{
			// Why the redirect: it is not an error that the loader returns, and the build must stop also then.
			name: "a loader that reads a param and then redirects stops the build",
			directory: ".build-value-redirect",
			code: "EBI_PRERENDER_PARAMS_LOADER",
			routes: buildValueRoute("/items/:id"),
			files: {
				"build-value.tsx": `import { redirect } from "../../../../dist/server/index.js";
export function loader({ params }) {
	try {
		return params.id;
	} catch {
		return redirect("/docs");
	}
}
export default function Item({ loaderData }) {
	return <h1>Item {loaderData}</h1>;
}`,
			},
		},
		{
			name: "a shell that holds a param as a number stops the build",
			directory: ".build-value-number",
			code: "EBI_PRERENDER_PARAMS_LOADER",
			routes: buildValueRoute("/items/:id"),
			files: {
				"build-value.tsx": `${buildValueHole}
export default function Item({ params }) {
	return (
		<Suspense fallback={<h1>Item {Number(params.id)}</h1>}>
			<Hole params={params} />
		</Suspense>
	);
}`,
			},
		},
		{
			name: "a canonical link from the origin of its `url` stops the build",
			directory: ".build-value-origin",
			code: "EBI_PRERENDER_ORIGIN",
			routes: buildValueRoute("/canonical"),
			files: {
				"build-value.tsx": `export function meta({ url }) {
	return [{ tagName: "link", rel: "canonical", href: url.href }];
}
export default function Canonical() {
	return <h1>Canonical</h1>;
}`,
			},
		},
		{
			// Why a layout and two pages: the build writes the layout's segment file for the first page
			// only, so only the document of the second page holds the origin. Why the byte: a Flight
			// chunk that is not UTF-8 is base64 in the HTML, so the origin is not text there.
			name: "the origin in the Flight data of a static page stops the build",
			directory: ".build-value-flight",
			code: "EBI_PRERENDER_ORIGIN",
			routes: `layout("build-layout", { server: () => import("./app/build-layout.tsx") }, [
			route("build-a", "/build/a", { server: () => import("./app/build-value.tsx"), prerender: true }),
			route("build-b", "/build/b", { server: () => import("./app/build-value.tsx"), prerender: true }),
		]),`,
			files: {
				"build-layout.tsx": `import { Outlet } from "../../../../dist/client/index.js";
export function loader({ url }) {
	return url.pathname === "/build/b" ? { thumb: Uint8Array.of(255), canonical: url.href } : null;
}
export default function Layout() {
	return <Outlet />;
}`,
				"build-value.tsx": `export default function Page() {
	return <h1>Page</h1>;
}`,
			},
		},
	])("a prerendered route with $name", async ({ directory, code, routes, files }) => {
		await buildValueFixture({ directory, routes, files }, (outcome) => {
			expect(outcome).toContain(code);
		});
	});

	it("a prerendered route with a valid use of params builds, and gets the output of its own params", async () => {
		// `build-value` has its params only in the hole. `pick` reads its param and answers the concrete
		// path of `pick-b`, so the param is real. `hold` answers the concrete path of `hold-b` and has
		// a hole, so its shell holds the params of one URL. `early` answers the build's URL for `late`.
		// The loader of `write` writes its param before the shell reads it.
		const routes = `${buildValueRoute("/items/:id")}
		route("pick", "/pick/:x", { server: () => import("./app/build-pick.tsx") }),
		route("pick-b", "/pick/b", { server: () => import("./app/build-pick.tsx"), prerender: true }),
		route("hold", "/hold/:x", { server: () => import("./app/build-hold.tsx") }),
		route("hold-b", "/hold/b", { server: () => import("./app/build-hold.tsx"), prerender: true }),
		resource("early", "/early/:name", { server: () => import("./app/build-early.ts") }),
		route("late", "/early/*", { server: () => import("./app/build-value.tsx"), prerender: true }),
		route("write", "/write/:id", { server: () => import("./app/build-write.tsx"), prerender: true }),`;
		const files = {
			"build-value.tsx": `${buildValueHole}
export default function Item({ params }) {
	return (
		<Suspense fallback={<h1>Item</h1>}>
			<Hole params={params} />
		</Suspense>
	);
}`,
			"build-pick.tsx": `export function loader({ params }) {
	return params.x;
}
export default function Pick({ loaderData }) {
	return <h1>Pick {loaderData}</h1>;
}`,
			"build-hold.tsx": `${buildValueHole}
export default function Hold({ params }) {
	return (
		<Suspense fallback={<h1>Hold {params.x}</h1>}>
			<Hole params={params} />
		</Suspense>
	);
}`,
			"build-early.ts": `export function loader() {
	return new Response("early");
}`,
			"build-write.tsx": `${buildValueHole}
export function loader({ params }) {
	params.id = "fixed";
	return params.id;
}
export default function Write({ params, loaderData }) {
	return (
		<Suspense fallback={<h1>Write {params.id} {loaderData}</h1>}>
			<Hole params={params} />
		</Suspense>
	);
}`,
		};
		await buildValueFixture({ directory: ".build-value-valid", routes, files }, (outcome, root) => {
			expect(outcome).toBe(BUILT);

			const built = join(root, "build");
			const manifest = readShells(built);

			expect(readFileSync(join(built, "client", "pick", "b", "index.html"), "utf8")).toMatch(
				/Pick (?:<!-- -->)?b/u,
			);
			expect(manifest["build-value"]?.prelude).toContain("<h1>Item</h1>");
			expect(manifest.write?.prelude).toMatch(
				/Write (?:<!-- -->)?fixed(?:<!-- -->)? (?:<!-- -->)?fixed/u,
			);
			// Why: a shell of `hold` would show the `b` of `/hold/b` for each URL, and `late` has no render.
			expect({ hold: manifest.hold, late: manifest.late }).toStrictEqual({
				hold: null,
				late: undefined,
			});
		});
	});

	it("a route or a public file at a page's payload URL stops the build", async () => {
		// Why two directories: the build imports the routes file, and Node caches a module by its path.
		const copy = (name: string): string => {
			const root = join(fixturesDirectory, name);
			rmSync(root, { recursive: true, force: true });
			cpSync(join(fixturesDirectory, "app"), root, {
				recursive: true,
				filter: (source) => !source.endsWith("/build"),
			});
			return root;
		};
		try {
			let root = copy(".payload-public");
			// Why a directory: a host serves `docs/_ebi/index.html` at `/docs/_ebi`.
			mkdirSync(join(root, "public", "docs", "_ebi"), { recursive: true });
			writeFileSync(join(root, "public", "docs", "_ebi", "index.html"), "<p>shadow</p>");

			await expect(buildFixture(".payload-public")).rejects.toThrow("EBI_PUBLIC_RESERVED");

			root = copy(".payload-route");
			const routesFile = join(root, "routes.ts");
			writeFileSync(
				routesFile,
				readFileSync(routesFile, "utf8").replace('"/usage"', '"/usage/_ebi"'),
			);

			await expect(buildFixture(".payload-route")).rejects.toThrow("EBI_ROUTE_RESERVED");
		} finally {
			for (const name of [".payload-public", ".payload-route"]) {
				rmSync(join(fixturesDirectory, name), { recursive: true, force: true });
			}
		}
	});

	it("a second build in one process prerenders its own route table", async () => {
		const root = join(fixturesDirectory, ".build-twice");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "site"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const routesFile = join(root, "routes.ts");
		try {
			await buildFixture(".build-twice");
			writeFileSync(
				routesFile,
				readFileSync(routesFile, "utf8").replace('"/about"', '"/about-us"'),
			);
			await buildFixture(".build-twice");
			const pages = readdirSync(join(root, "build", "client"));

			expect(pages).toContain("about-us");
			expect(pages).not.toContain("about");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("a server route's handle that is not a client reference stops the build", async () => {
		const root = join(fixturesDirectory, ".handle-fail");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "app"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		// Why the usage route: it is not prerendered, so only the build's route check can catch it.
		const usageFile = join(root, "app", "usage.tsx");
		writeFileSync(
			usageFile,
			`${readFileSync(usageFile, "utf8")}\nexport const handle = { crumb: (): string => "Usage" };\n`,
		);
		try {
			await expect(buildFixture(".handle-fail")).rejects.toThrow("EBI_HANDLE_NOT_CLIENT");
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("a page with no error has no robots tag", async () => {
		const { status, html } = await load("/docs");

		expect(status).toBe(200);
		expect(html).not.toContain('name="robots"');
	});

	it("a loader's notFound() sends a 404 with the nearest boundary", async () => {
		const { status, html } = await load("/docs/missing");

		expect(status).toBe(404);
		expect(html).toMatch(/id="docs-error">404 Not Found/u);
		// The root layout stays; the docs boundary renders in place of the docs layout.
		expect(html).toContain("<nav>");
		expect(html).toMatch(/<head>.*<meta name="robots" content="noindex"\/>.*<\/head>/u);
	});

	it("a loader error sends a 500 and hides its message in production", async () => {
		const { status, html } = await load("/docs/broken");

		expect(status).toBe(500);
		expect(html).toMatch(/id="docs-error">error Unexpected Server Error/u);
		expect(html).not.toContain("the docs database is down");
	});

	it("the routes file's handleError gets each server error, and the client build lacks it", async () => {
		await load("/docs/broken?probe=handle");
		await load("/shaky?probe=handle");
		await load("/docs/missing?probe=handle");
		// The same error object on two requests, and a hook that rejects on the second one.
		await load("/boom/42?probe=handle");
		await load("/boom/42?reject&probe=handle");
		const handled: { message: string; url: string; routeId?: string; digest?: string }[] = await (
			await fetch(`${base("errors")}/handled`)
		).json();
		const probed = handled.filter((entry) => entry.url.endsWith("probe=handle"));
		const boom: unknown = expect.objectContaining({
			message: "the item store is down",
			routeId: "boom",
			params: { itemId: "42" },
		});

		expect(probed).toStrictEqual([
			expect.objectContaining({
				message: "the docs database is down",
				routeId: "broken",
				digest: expect.stringMatching(/^ebi-server-error:/u),
				params: {},
			}),
			expect.objectContaining({
				message: "the layout failed",
				url: expect.stringContaining("/shaky?"),
			}),
			boom,
			boom,
		]);

		const client = join(fixturesDirectory, "errors", "build", "client");
		const files = readdirSync(client, { recursive: true, encoding: "utf8" });
		const leaked = files.filter((file) => {
			const path = join(client, file);
			return statSync(path).isFile() && readFileSync(path, "utf8").includes("ebi-tracker-sdk");
		});

		expect(leaked).toStrictEqual([]);
	});

	it("handleError gives each request its own params when two requests throw one error", async () => {
		await Promise.all([load("/boom/41?pair&probe=pair"), load("/boom/42?pair&probe=pair")]);
		const handled: { url: string; params: { itemId?: string } }[] = await (
			await fetch(`${base("errors")}/handled`)
		).json();
		const pairs = handled
			.filter((entry) => entry.url.endsWith("probe=pair"))
			.map(({ url, params }) => [new URL(url).pathname, params.itemId])
			.toSorted(([first = ""], [second = ""]) => first.localeCompare(second));

		expect(pairs).toStrictEqual([
			["/boom/41", "41"],
			["/boom/42", "42"],
		]);
	});

	it("a prerendered client route whose search schema throws stops the build", async () => {
		const root = join(fixturesDirectory, ".prerender-schema-fail");
		rmSync(root, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "errors"), root, {
			recursive: true,
			filter: (source) => !source.endsWith("/build"),
		});
		const routesFile = join(root, "routes.ts");
		writeFileSync(
			routesFile,
			readFileSync(routesFile, "utf8").replace(
				"search: tabSearch,",
				"search: tabSearch,\n\t\t\t\tprerender: true,",
			),
		);
		const searchFile = join(root, "app", "search.ts");
		writeFileSync(
			searchFile,
			readFileSync(searchFile, "utf8").replace(
				"validate: (value) => {",
				'validate: (value) => {\n\t\t\tif (value != null) {\n\t\t\t\tthrow new Error("the schema broke");\n\t\t\t}',
			),
		);
		try {
			await expect(buildFixture(".prerender-schema-fail")).rejects.toThrow(
				"EBI_PRERENDER_ROUTE_ERROR",
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("handleError gets each segment that fails, once, with its own route", async () => {
		const { status } = await load("/twice?probe=twice");
		const handled: { message: string; url: string; routeId?: string }[] = await (
			await fetch(`${base("errors")}/handled`)
		).json();
		const probed = handled.filter((entry) => entry.url.endsWith("probe=twice"));

		expect(status).toBe(500);
		expect(
			probed
				.map(({ message, routeId }) => ({ message, routeId }))
				.toSorted((a, b) => a.message.localeCompare(b.message)),
		).toStrictEqual([
			{ message: "the layout meta failed", routeId: "twice" },
			{ message: "the page meta failed", routeId: "twice-page" },
		]);
	});

	it("the host gets an HTML render error once, as a framework error or as the handler's", async () => {
		// Why the built handler: `onError` is the host's `frameworkErrors`, and this fixture has no host.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build's entry has this shape.
		const build = (await import(
			pathToFileURL(join(import.meta.dirname, "fixtures/errors/build/server/rsc/index.js")).href
		)) as {
			default: {
				fetch: (
					request: globalThis.Request,
					context: { onError: (error: unknown) => void },
				) => Promise<Response>;
			};
		};
		const serve = async (
			path: string,
			userAgent = "Mozilla/5.0",
		): Promise<{ status?: number; framework: unknown[]; thrown: unknown[] }> => {
			const framework: unknown[] = [];
			const thrown: unknown[] = [];
			let status: number | undefined;
			try {
				const response = await build.default.fetch(
					new globalThis.Request(`http://app.example${path}`, {
						headers: { "user-agent": userAgent },
					}),
					{
						onError: (error) => {
							framework.push(error);
						},
					},
				);
				status = response.status;
				await response.text();
			} catch (error) {
				thrown.push(error);
			}
			const message = (error: unknown): string =>
				error instanceof Error ? error.message : String(error);
			return {
				...(status != null && { status }),
				framework: framework.map((error) => message(error)),
				thrown: thrown.map((error) => message(error)),
			};
		};

		expect({
			rethrow: await serve("/rethrow"),
			void: await serve("/void-throw"),
			// A bot waits for the whole page, so an error under `Suspense` comes before the first byte.
			voidSuspense: await serve("/void-suspense", "Googlebot/2.1"),
		}).toStrictEqual({
			// The boundary throws the widget's error again, so it goes to the host only as the handler's.
			rethrow: { framework: [], thrown: ["the widget and its fallback failed"] },
			// A thrown `undefined` is an error too, and the boundary renders in its place.
			void: { status: 500, framework: ["undefined"], thrown: [] },
			voidSuspense: { status: 500, framework: ["undefined"], thrown: [] },
		});
	});

	it("a form body that does not parse sends a 400 with the boundary, and reports no server error", async () => {
		const response = await fetch(`${base("errors")}/docs/act?probe=form`, {
			method: "POST",
			// Why: a multipart body needs a boundary, so `Request.formData()` throws for this one.
			headers: { origin: base("errors"), "content-type": "multipart/form-data" },
			body: "kind=created",
		});
		const html = await response.text();
		const handled: { url: string }[] = await (await fetch(`${base("errors")}/handled`)).json();

		// Why not a 500: the action did not run. With no `kind`, it throws an `Error`.
		expect(response.status).toBe(400);
		expect(html).toMatch(/id="docs-error">400 Bad Request/u);
		expect(handled.filter((entry) => entry.url.endsWith("probe=form"))).toStrictEqual([]);
	});

	it("a form body that the host read already is a server error, not a 400", async () => {
		// Why the built handler: the fixture's server gives the handler a body that no one read.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build's entry has this shape.
		const build = (await import(
			pathToFileURL(join(import.meta.dirname, "fixtures/errors/build/server/rsc/index.js")).href
		)) as {
			default: {
				fetch: (
					request: globalThis.Request,
					context: { onError: (error: unknown) => void },
				) => Promise<Response>;
			};
		};
		const request = new globalThis.Request("http://app.example/docs/act", {
			method: "POST",
			headers: { origin: "http://app.example" },
			body: new URLSearchParams({ kind: "created" }),
		});
		await request.text();
		const reported: unknown[] = [];

		const response = await build.default.fetch(request, {
			onError: (error) => {
				reported.push(error);
			},
		});
		await response.text();

		expect(response.status).toBe(500);
		expect(reported).toHaveLength(1);
	});

	it("an action that throws sends its status with the boundary and hides its message", async () => {
		const post = async (kind: string, headers: Record<string, string> = {}): Promise<Response> =>
			fetch(`${base("errors")}/docs/act`, {
				method: "POST",
				headers: { origin: base("errors"), ...tabBuild("errors"), ...headers },
				body: new URLSearchParams({ kind }),
				redirect: "manual",
			});
		const failed = await post("error");
		const html = await failed.text();
		const busy = await post("busy");
		const created = await post("created", { "x-ebi": "action" });
		const busyHtml = await busy.text();
		// Why: a 401 keeps the action's challenge, on a client submit too.
		const challenge = await post("unauthorized", { "x-ebi": "action" });
		await challenge.body?.cancel();
		// Why: a log or a monitor reads the status of a client submit too, as in React Router.
		const client = await Promise.all(
			[
				["error", {}],
				["forbidden", {}],
				["unauthorized", {}],
				["forbidden", { "x-ebi-fetcher": "1" }],
			].map(async ([kind, extra]) => {
				const answer = await post(kind as string, { "x-ebi": "action", ...(extra as object) });
				await answer.body?.cancel();
				return answer.status;
			}),
		);

		expect(failed.status).toBe(500);
		expect(html).toMatch(/id="docs-error">error Unexpected Server Error/u);
		expect(html).not.toContain("the mail server is down");
		expect({
			// A thrown error `Response` keeps its headers on the error page.
			busy: [
				busy.status,
				busy.headers.get("retry-after"),
				busy.headers.get("cache-control"),
				busy.headers.get("location"),
				...busy.headers.getSetCookie(),
			],
			// The page's Flight data keeps no `Location` of the replaced body.
			busyPage: /id="docs-error">429/u.test(busyHtml) && !busyHtml.includes("location"),
			// A status with no body, and a 201 with a `Location`, go out as they are.
			reset: (await post("reset")).status,
			read: (await post("read")).status,
			created: [created.status, created.headers.get("location")],
			client,
			challenge: [challenge.status, challenge.headers.get("www-authenticate")],
		}).toStrictEqual({
			busy: [429, "5", "private, no-store", null, "tries=1; Path=/"],
			busyPage: true,
			reset: 205,
			read: 422,
			created: [201, "/docs/act/1"],
			client: [500, 403, 401, 403],
			challenge: [401, 'Bearer realm="ebi"'],
		});
	});

	it("an action that throws shows the boundary on a client submit and from a fetcher", async () => {
		for (const [form, text] of [
			["#error", "error Unexpected Server Error"],
			["#forbidden", "403 Forbidden"],
			["#fetcher", "403 Forbidden"],
			["#unauthorized", "401 Unauthorized"],
		] as const) {
			const { page } = await openPage("errors", "/docs/act");
			// Why: a document load, as for a session that ended, would clear it.
			await page.evaluate(() => Object.assign(globalThis, { kept: true }));
			const posted = page.waitForRequest((request) => request.method() === "POST");
			await page.click(`${form} button`);
			await page.waitForSelector(`#docs-error:text('${text}')`);

			// The router sent the form, not the browser.
			expect((await posted).headers()["x-ebi"]).toBe("action");
			await expect(page.content()).resolves.not.toContain("the mail server is down");
			await expect(page.evaluate(() => "kept" in globalThis)).resolves.toBe(true);

			await page.close();
		}
	});

	it("a loader's 401 renders on a client navigation, thrown to the boundary or returned as data", async () => {
		const visit = async (
			mode: string,
			shown: string,
		): Promise<{ kept: boolean; documents: string[] }> => {
			const { page } = await openPage("errors", "/docs");
			const documents: string[] = [];
			page.on("request", (request) => {
				if (request.resourceType() === "document") {
					documents.push(new URL(request.url()).pathname);
				}
			});
			const href = `/docs/signed-out?mode=${mode}`;
			// Why: a document load clears it.
			await page.evaluate((target) => {
				Object.assign(globalThis, { kept: true });
				const link = document.createElement("a");
				link.href = target;
				link.textContent = "Signed out";
				document.body.append(link);
			}, href);
			await coldClick(page, href);
			await page.waitForSelector(shown);
			const result = { kept: await page.evaluate(() => "kept" in globalThis), documents };
			await page.close();
			return result;
		};

		// As in React Router: a thrown `Response` is the route's error, not a session that ended. An app
		// that must leave the page throws `redirect()`, or answers the 401 from middleware.
		await expect(visit("throw", "#docs-error:text('401 Unauthorized')")).resolves.toStrictEqual({
			kept: true,
			documents: [],
		});
		// A 401 with ebi's payload type renders its page, as on a document load and in React Router.
		await expect(visit("data", "#signed-out:text('Signed out as nobody')")).resolves.toStrictEqual({
			kept: true,
			documents: [],
		});
	});

	it("keeps no prefetch of a loader's 401 page, so the click reads it again", async () => {
		const { page, requests } = await openPage("errors", "/docs");
		const href = "/docs/signed-out?mode=data";
		await page.evaluate((target) => {
			const link = document.createElement("a");
			link.href = target;
			link.textContent = "Signed out";
			document.body.append(link);
		}, href);
		const isRead = (request: Request): boolean =>
			new URL(request.url()).pathname === "/docs/signed-out/_ebi";
		// Why failed too: the router aborts the hover's request when its 401 arrives.
		const hovered = Promise.race([
			page.waitForEvent("requestfinished", isRead),
			page.waitForEvent("requestfailed", isRead),
		]);
		const documents: string[] = [];
		page.on("request", (request) => {
			if (request.resourceType() === "document") {
				documents.push(request.url());
			}
		});
		await page.hover(`a[href="${href}"]`);
		await hovered;
		// Why a timer in the page: the network can end the request before the page's code reads its
		// 401, and a click in between takes the request and renders its answer, as it should.
		await page.evaluate(async () => {
			await new Promise((resolve) => {
				setTimeout(resolve, 100);
			});
		});
		// The session changes before the click.
		await page.context().addCookies([{ name: "who", value: "ada", url: base("errors") }]);
		await page.click(`a[href="${href}"]`);
		await page.waitForSelector("#signed-out");

		await expect(page.textContent("#signed-out")).resolves.toBe("Signed out as ada");
		expect(requests.filter((path) => path.startsWith("/docs/signed-out/_ebi?"))).toHaveLength(2);
		expect(documents).toStrictEqual([]);

		await page.close();
	});

	it("an action's answer that is not Flight shows its status, or leaves the page for a 2xx", async () => {
		for (const [form, text] of [
			["#no-action", "405"],
			["#fetcher-no-action", "405"],
			["#conflict", "409"],
			["#fetcher-conflict", "409"],
			["#created", null],
			["#fetcher-created", null],
		] as const) {
			const { page } = await openPage("errors", "/docs/act");
			const errors: string[] = [];
			page.on("pageerror", (error) => errors.push(error.message));
			// Why: a document load of the page would clear it.
			await page.evaluate(() => Object.assign(globalThis, { kept: true }));
			const isPost = (request: Request): boolean => request.method() === "POST";
			// Why both: the router cancels the body of an answer that is not Flight, so it can fail.
			const settled = Promise.race([
				page.waitForEvent("requestfinished", isPost),
				page.waitForEvent("requestfailed", isPost),
			]);
			await page.click(`${form} button`);
			await settled;
			if (text != null) {
				await page.waitForSelector(`#docs-error:text('${text}')`);
			}
			await page.waitForLoadState("networkidle");

			// The page stays, with no document load and no error in the browser.
			expect({
				act: await page.locator("#act").count(),
				kept: await page.evaluate(() => "kept" in globalThis),
				path: new URL(page.url()).pathname,
				errors,
			}).toStrictEqual({
				act: text == null ? 1 : 0,
				kept: true,
				path: "/docs/act",
				errors: [],
			});

			await page.close();
		}
	});

	it("a route's own boundary renders inside its layout", async () => {
		const { status, html } = await load("/docs/own");

		expect(status).toBe(500);
		expect(html).toMatch(/id="docs-layout"/u);
		expect(html).toMatch(/id="own-error">/u);
	});

	it("a server component's notFound() sends a 404", async () => {
		const { status, html } = await load("/docs/gone");

		expect(status).toBe(404);
		expect(html).toMatch(/id="docs-error">404 Not Found/u);
	});

	it("a client route's error on a document load renders the route's own boundary", async () => {
		const { status, html } = await load("/docs/client?tab=bad");

		expect(status).toBe(400);
		expect(html).toMatch(/id="own-error">400 Bad Request/u);
		expect(html).not.toMatch(/id="docs-error"/u);
	});

	it("a layout component's error renders the layout's boundary, not the page's", async () => {
		const { status, html } = await load("/shaky");

		expect(status).toBe(500);
		expect(html).toMatch(/id="shaky-error">/u);
		expect(html).not.toMatch(/id="own-error"/u);
	});

	it("a client navigation to a failing layout renders the layout's boundary", async () => {
		const { page } = await openPage("errors", "/docs");
		await coldClick(page, "/shaky");
		await page.waitForSelector("#shaky-error");

		await expect(page.locator("#own-error").count()).resolves.toBe(0);

		await page.close();
	});

	it("a URL with no route follows the root layout's redirect", async () => {
		const { status, location } = await load("/private/nope");

		expect(status).toBe(302);
		expect(location).toBe("/docs");
	});

	it("a URL with no route sends a 404 with the root boundary", async () => {
		const { status, html } = await load("/nope");

		expect(status).toBe(404);
		expect(html).toMatch(/id="root-error">404 Not Found/u);
		expect(html).toContain('<meta name="robots" content="noindex"/>');
	});

	it("a redirect from a page or a layout loader redirects the document", async () => {
		await expect(load("/docs/old")).resolves.toMatchObject({ status: 302, location: "/docs" });
		await expect(load("/legacy")).resolves.toMatchObject({ status: 302, location: "/docs" });
	});

	it("an error page hydrates with no error", async () => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			// Why the URL check: Chromium logs the 404 status of the document itself as an error.
			if (message.type() === "error" && message.location().url !== page.url()) {
				errors.push(message.text());
			}
		});
		await page.goto(`${base("errors")}/docs/missing`, { waitUntil: "networkidle" });

		expect(errors).toStrictEqual([]);

		await page.close();
	});

	it("a client navigation shows the boundary, and the next navigation clears it", async () => {
		const { page, requests } = await openPage("errors", "/docs");
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/docs/missing");
			await page.waitForSelector("#docs-error:text('404 Not Found')");
		});

		expect(during).toStrictEqual(["/docs/missing/_ebi?_ebi_key=missing%40%2Fdocs%2Fmissing"]);

		await coldClick(page, "/docs");
		await page.waitForSelector("#index");

		await expect(page.locator("#docs-error").count()).resolves.toBe(0);

		await page.close();
	});

	it("a client navigation follows a redirect from a page or a layout", async () => {
		const { page } = await openPage("errors", "/docs/own");
		await coldClick(page, "/docs/old");
		await page.waitForURL(/\/docs$/u);
		await page.waitForSelector("#index");
		await coldClick(page, "/legacy");
		// Why the idle wait: `#index` is on screen before the click, so it does not mark the end.
		await page.waitForLoadState("networkidle");
		await page.waitForSelector("#index");

		expect(new URL(page.url()).pathname).toBe("/docs");

		await page.close();
	});

	it("a client navigation to a URL with no route loads the 404 document", async () => {
		const { page } = await openPage("errors", "/docs");
		await coldClick(page, "/nope");
		await page.waitForSelector("#root-error:text('404 Not Found')");

		expect(new URL(page.url()).pathname).toBe("/nope");

		await page.close();
	});

	it("an error in a client route renders its boundary in the browser", async () => {
		const { page } = await openPage("errors", "/docs/client");
		await page.click("#break");
		await page.waitForSelector("#own-error:text('client failure')");

		await expect(page.locator("#docs-layout").count()).resolves.toBe(1);

		await page.close();
	});
});

describe("site on app-server", () => {
	it("each script of a rendered or PPR page carries the request's nonce", async () => {
		for (const path of ["/pricing", "/gallery", "/contact"]) {
			const response = await fetch(`${base("site-app-server")}${path}`);
			const nonce = /'nonce-(?<value>[^']+)'/u.exec(
				response.headers.get("content-security-policy") ?? "",
			)?.groups?.value;
			const tags = (await response.text()).match(/<script[^>]*>/gu) ?? [];
			const trusted = (tag: string): boolean => tag.includes(`nonce="${nonce ?? ""}"`);
			// Why not the raw one: a script from raw HTML must not get the nonce. The Flight data holds
			// it again, with escaped quotes.
			const isRaw = (tag: string): boolean => /\bid=\\*"raw\\*"/u.test(tag);

			expect(nonce).toBeDefined();
			expect(tags.length).toBeGreaterThan(0);

			expect(tags.filter((tag) => !isRaw(tag) && !trusted(tag))).toStrictEqual([]);

			expect(tags.filter((tag) => isRaw(tag) && trusted(tag))).toStrictEqual([]);
		}
	});

	it("the CSP blocks only an untrusted script, on each kind of page and after a navigation", async () => {
		const ran: Record<string, string> = {};
		const themes: Record<string, string | undefined> = {};
		const clientScripts: Record<string, string> = {};
		for (const path of ["/", "/pricing", "/contact"]) {
			const page = await browser.newPage();
			const violations: string[] = [];
			await page.exposeFunction("reportViolation", (detail: string) => {
				violations.push(detail);
			});
			await page.addInitScript(() => {
				document.addEventListener("securitypolicyviolation", (event) => {
					// oxlint-disable-next-line typescript/no-unsafe-call -- the test exposes this function above.
					Reflect.get(
						globalThis,
						"reportViolation",
					)(`${event.violatedDirective} ${event.blockedURI}`);
				});
			});
			await page.goto(base("site-app-server") + path, { waitUntil: "networkidle" });
			ran[path] = await page.evaluate(
				() =>
					`${String(Reflect.get(globalThis, "trustedRan"))} ${String(Reflect.get(globalThis, "rawRan"))}`,
			);
			themes[path] = await page.evaluate(() => document.documentElement.dataset.theme);
			clientScripts[path] = await page.evaluate(() =>
				String(Reflect.get(globalThis, "clientScriptRan")),
			);
			await hover(page, "/about");
			await page.click('a[href="/about"]');
			await page.waitForSelector("h1:text('About')");

			// Why one on /pricing: its raw-HTML script must stay blocked.
			expect({ path, violations: violations.length }).toStrictEqual({
				path,
				violations: path === "/pricing" ? 1 : 0,
			});

			await page.close();
		}

		// The script with `nonce()` ran on the PPR page; the one from raw HTML did not.
		expect(ran["/pricing"]).toBe("true undefined");
		// The root layout's theme script, as mantle's, ran on a static, a PPR, and a rendered page.
		expect(themes).toStrictEqual({ "/": "light", "/pricing": "light", "/contact": "light" });
		// A client component's script with `useNonce()` ran on each kind of page too.
		expect(clientScripts).toStrictEqual({ "/": "true", "/pricing": "true", "/contact": "true" });
	});

	it("serves a static page from the client build, as brotli", async () => {
		const response = await fetch(`${base("site-app-server")}/about`, {
			headers: { "accept-encoding": "br" },
		});

		expect(response.headers.get("content-encoding")).toBe("br");
		expect(response.headers.get("cache-control")).toContain("public");
		await expect(response.text()).resolves.toMatch(/<h1>About<\/h1>/u);
	});

	it("a page with a non-ASCII path answers the spelling of a request, as a file and from the server", async () => {
		const prerendered = await fetch(`${base("site-app-server")}/caf%C3%A9`);
		const rendered = await fetch(`${base("site-app-server")}/caf%C3%A9/t%C3%A9`);

		// Why the header: the host sends it for a file of the client build.
		expect(prerendered.headers.get("cache-control")).toContain("public");
		await expect(prerendered.text()).resolves.toMatch(/<h1>Café<\/h1>/u);
		expect(rendered.status).toBe(200);
		await expect(rendered.text()).resolves.toMatch(/<h1>Dish <!-- -->té<\/h1>/u);
	});

	it("streams a partial prerender through the pipeline", async () => {
		const response = await fetch(`${base("site-app-server")}/pricing`, {
			headers: { "x-region": "eu" },
		});

		expect(response.headers.get("x-ebi")).toBe("ppr");
		await expect(response.text()).resolves.toMatch(/Prices for (?:<!-- -->)?eu/u);
	});

	it("sends a cache header for each kind of response that no shared cache can keep", async () => {
		const at = base("site-app-server");
		const cacheControl = async (path: string, init?: RequestInit): Promise<string | null> =>
			(await fetch(`${at}${path}`, { redirect: "manual", ...init })).headers.get("cache-control");

		expect({
			staticPage: await cacheControl("/about"),
			pprPage: await cacheControl("/pricing"),
			renderedPage: await cacheControl("/contact"),
			navigationPayload: await cacheControl("/contact/_ebi?_ebi_key=contact%40%2Fcontact", {
				headers: tabBuild("site-app-server"),
			}),
			actionPayload: await cacheControl("/contact", {
				method: "POST",
				headers: { origin: at, "x-ebi": "action" },
				body: new URLSearchParams({ email: "nobody" }),
			}),
			actionRedirect: await cacheControl("/contact", {
				method: "POST",
				headers: { origin: at },
				body: new URLSearchParams({ email: "a@example.com" }),
			}),
			notFound: await cacheControl("/no-such-page"),
		}).toStrictEqual({
			staticPage: "public, max-age=0, must-revalidate",
			pprPage: "private, no-store",
			renderedPage: "private, no-store",
			navigationPayload: "private, no-store",
			actionPayload: "private, no-store",
			actionRedirect: "private, no-store",
			notFound: "private, no-store",
		});
	});

	it("an action's redirect keeps its cookie, with and without JavaScript", async () => {
		const at = base("site-app-server");
		const cookies = async (headers: Record<string, string>): Promise<string[]> =>
			(
				await fetch(`${at}/contact`, {
					method: "POST",
					headers: { origin: at, ...headers },
					body: new URLSearchParams({ email: "a@example.com" }),
					redirect: "manual",
				})
			).headers.getSetCookie();

		expect({
			native: await cookies({}),
			enhanced: await cookies({ "x-ebi": "action" }),
		}).toStrictEqual({
			native: ["subscribed=1; Path=/"],
			enhanced: ["subscribed=1; Path=/"],
		});
	});

	it("renders a loader's thrown Response as a route error, privately, on a document and a navigation", async () => {
		const at = base("site-app-server");
		const answer = async (path: string, headers?: Record<string, string>): Promise<string> => {
			const response = await fetch(`${at}${path}`, { headers: headers ?? {} });
			return `${response.status} ${response.headers.get("cache-control") ?? "none"}`;
		};

		expect({
			document: await answer("/gone"),
			navigation: await answer("/gone/_ebi?_ebi_key=gone%40%2Fgone", tabBuild("site-app-server")),
		}).toStrictEqual({
			document: "410 private, no-store",
			// The navigation answer carries the error segment, which the router renders.
			navigation: "200 private, no-store",
		});
	});

	it("refuses an action from another site or with no origin, before it runs", async () => {
		for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, {}]) {
			const response = await fetch(`${base("site-app-server")}/contact`, {
				method: "POST",
				headers,
				body: new URLSearchParams({ email: "a@example.com" }),
				redirect: "manual",
			});

			expect(response.status).toBe(403);
			expect(response.headers.get("location")).toBeNull();
			await expect(response.text()).resolves.toMatch(/^EBI_ACTION_ORIGIN/u);
		}
	});

	it("runs a no-JS form action", async () => {
		const valid = await fetch(`${base("site-app-server")}/contact`, {
			method: "POST",
			headers: { origin: base("site-app-server") },
			body: new URLSearchParams({ email: "a@example.com" }),
			redirect: "manual",
		});

		expect(valid.status).toBe(303);
		expect(valid.headers.get("location")).toBe("/thanks");
	});

	it("makes no request on a prefetched navigation", async () => {
		const { page, requests } = await openPage("site-app-server", "/");
		await hover(page, "/about");
		const during = await requestsDuring(requests, async () => {
			await page.click('a[href="/about"]');
			await page.waitForSelector("h1:text('About')");
		});

		expect(during).toStrictEqual([]);

		await page.close();
	});

	it("sends a segment file with an immutable cache", async () => {
		const { page, requests } = await openPage("site-app-server", "/");
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/about");
			await page.waitForSelector("h1:text('About')");
		});
		await page.close();

		expect(during).toStrictEqual([expect.stringMatching(/^\/assets\/ebi\/[\da-f]{16}\/about/u)]);

		const segment = await fetch(`${base("site-app-server")}${during[0] ?? ""}`);

		expect(segment.status).toBe(200);
		expect(segment.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
	});
});

describe("auth on app-server", () => {
	const login = "https://login.example.test/";
	const toLogin = `GET ${login} document`;

	/**
	 * A fixture page, and a function that lists each request that it made since, on any origin, as
	 * `METHOD where kind`. Why its own list: `openPage` records only the fixture's origin, and a login
	 * request must show.
	 */
	/** The request that a redirect chain starts with. */
	const first = (sent: Request): Request => {
		const from = sent.redirectedFrom();
		return from == null ? sent : first(from);
	};
	/** The path of the request that marks when the old page's timers ran. See `untilLogin`. */
	const settled = "/settled";

	async function openWatched(path: string): Promise<{ page: Page; requests: () => string[] }> {
		const { page } = await openPage("site-app-server", path);
		const sent: Request[] = [];
		page.on("request", (request) => {
			sent.push(request);
		});
		// Why the filter: for a `redirect: "manual"` fetch, Chromium reports the redirect's target as a
		// request that it aborts and never sends. A followed redirect waits on the login host, with no failure.
		const unsent = (request: Request): boolean =>
			!request.isNavigationRequest() &&
			request.redirectedFrom() != null &&
			request.failure()?.errorText === "net::ERR_ABORTED";
		const requests = (): string[] =>
			sent
				.filter((request) => !unsent(request) && new URL(first(request).url()).pathname !== settled)
				.map((request) => {
					const url = new URL(request.url());
					const at = base("site-app-server");
					const where = url.origin === at ? url.pathname + url.search : url.href;
					const kind = request.isNavigationRequest() ? "document" : "fetch";
					return `${request.method()} ${where} ${kind}`;
				});
		return { page, requests };
	}

	/** Sets the session cookie that the fixture's auth reads: `ended` or `moved`. */
	async function setSession(page: Page, value: "ended" | "moved"): Promise<void> {
		await page.context().addCookies([{ name: "session", value, url: base("site-app-server") }]);
	}

	/** Hovers a link, and waits until its prefetch request and each redirect after it settle. */
	async function prefetch(page: Page, href: string, request: RegExp): Promise<void> {
		// Why not `networkidle`: the network can look idle before a redirect is followed.
		// Why the status: Chromium can report a redirect done before it starts the next request.
		const last = async (sent: Request): Promise<boolean> => {
			const status = (await sent.response())?.status() ?? 0;
			return request.test(first(sent).url()) && (status < 300 || status >= 400);
		};
		const done = Promise.race([
			page.waitForEvent("requestfinished", last),
			page.waitForEvent("requestfailed", last),
		]);
		await page.hover(`a[href="${href}"]`);
		await done;
	}

	/**
	 * Clicks `selector`, and waits until the browser asks for the login page as a document and
	 * the old page's timers from the click ran. Why: a request that the old page sends after it starts
	 * to leave, such as a prefetch after its intent delay (65 ms), must show. The click starts a timer
	 * that requests `settled`, and the old page runs it after each earlier timer, at any CPU speed.
	 * Why not `page.evaluate`: it waits for the pending navigation, and the login host never answers.
	 */
	async function untilLogin(page: Page, selector: string): Promise<void> {
		await page.evaluate((marker) => {
			const mark = (): void => {
				setTimeout(() => {
					void fetch(marker, { redirect: "manual" }).catch(() => null);
				}, 100);
			};
			document.addEventListener("click", mark, { capture: true, once: true });
		}, settled);
		const asked = page.waitForRequest(
			(request) => request.url() === login && request.isNavigationRequest(),
		);
		const marked = page.waitForRequest((request) => new URL(request.url()).pathname === settled);
		// Why the mouse: `page.click` waits for a document load that it starts, and the login host
		// never answers.
		const box = await page.locator(selector).boundingBox();
		if (box == null) {
			throw new Error(`no ${selector} to click`);
		}
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		await Promise.all([asked, marked]);
	}

	/** Adds a link to a path that the fixture's pages do not link to. */
	async function addLink(page: Page, href: string): Promise<void> {
		await page.evaluate((target) => {
			const anchor = document.createElement("a");
			anchor.href = target;
			anchor.textContent = target;
			document.body.prepend(anchor);
		}, href);
	}

	/** Adds a form whose button posts to `action`, with a valid email. */
	async function addForm(page: Page, action: string): Promise<void> {
		await page.evaluate((target) => {
			const form = document.createElement("form");
			form.method = "post";
			// Why a `formaction`: the button's target wins over the form's.
			form.action = "/";
			const input = document.createElement("input");
			input.name = "email";
			input.value = "a@example.com";
			const button = document.createElement("button");
			button.type = "submit";
			button.textContent = "Post it";
			button.setAttribute("formaction", target);
			form.append(input, button);
			document.body.prepend(form);
		}, action);
	}

	const contactPayload = "GET /contact/_ebi?_ebi_key=contact%40%2Fcontact fetch";

	it("loads the document of a link whose payload gets a 401, and keeps no prefetch of it", async () => {
		const { page, requests } = await openWatched("/");
		await setSession(page, "ended");
		await prefetch(page, "/contact", /\/contact\/_ebi\?/u);

		expect(requests()).toStrictEqual([contactPayload]);
		expect(page.url()).toBe(`${base("site-app-server")}/`);

		await untilLogin(page, 'a[href="/contact"]');

		// The click asks again, and the document load gets the login redirect.
		expect(requests()).toStrictEqual([
			contactPayload,
			contactPayload,
			"GET /contact document",
			toLogin,
		]);

		await page.close();
	});

	it("loads the document of a link whose payload gets a redirect, and does not follow it in a prefetch", async () => {
		const { page, requests } = await openWatched("/");
		await setSession(page, "moved");
		await prefetch(page, "/contact", /\/contact\/_ebi\?/u);

		expect(requests()).toStrictEqual([contactPayload]);

		await untilLogin(page, 'a[href="/contact"]');

		expect(requests()).toStrictEqual([
			contactPayload,
			contactPayload,
			"GET /contact document",
			toLogin,
		]);

		await page.close();
	});

	it("does not follow a redirect of a segment file in a prefetch", async () => {
		const { page, requests } = await openWatched("/");
		await setSession(page, "moved");
		await prefetch(page, "/about", /\/about\/_ebi\?/u);

		// The file gets the redirect, so the router asks the server; it follows neither redirect.
		expect(requests()).toStrictEqual([
			expect.stringMatching(/^GET \/assets\/ebi\/\w+\/about~40~2Fabout\.rsc fetch$/u),
			"GET /about/_ebi?_ebi_key=about%40%2Fabout fetch",
		]);

		await page.close();
	});

	it("loads the document of a PPR page whose holes get a 401", async () => {
		const { page, requests } = await openWatched("/");
		await prefetch(page, "/pricing", /\/assets\/ebi\//u);
		await setSession(page, "ended");
		const start = requests().length;
		await untilLogin(page, 'a[href="/pricing"]');

		expect(requests().slice(start)).toStrictEqual([
			expect.stringMatching(/^GET \/pricing\/_ebi\?\S+ fetch$/u),
			"GET /pricing document",
			toLogin,
		]);

		await page.close();
	});

	it("loads the form's target as a document when its action gets a 401", async () => {
		const { page, requests } = await openWatched("/");
		await addForm(page, "/contact");
		await setSession(page, "ended");
		await untilLogin(page, "text=Post it");

		// The action did not run, and does not run again: the document load is a GET.
		expect(requests()).toStrictEqual(["POST /contact fetch", "GET /contact document", toLogin]);

		await page.close();
	});

	it("loads the document of a page with a fragment whose action gets a 401", async () => {
		const { page, requests } = await openWatched("/contact#email");
		await setSession(page, "ended");
		await page.fill('input[name="email"]', "a@example.com");
		await untilLogin(page, 'button[type="submit"]');

		expect(requests()).toStrictEqual(["POST /contact fetch", "GET /contact document", toLogin]);

		await page.close();
	});

	it("loads the form's target as a document when middleware redirects its action", async () => {
		const { page, requests } = await openWatched("/contact");
		await setSession(page, "moved");
		await page.fill('input[name="email"]', "a@example.com");
		await untilLogin(page, 'button[type="submit"]');

		// Why a GET: the redirect does not show that the action did not run, so it must not run again.
		expect(requests()).toStrictEqual(["POST /contact fetch", "GET /contact document", toLogin]);

		await page.close();
	});

	it("sends a loader's redirect to another origin to the document, and a prefetch does not follow it", async () => {
		const { page, requests } = await openWatched("/");
		await addLink(page, "/sign-in");
		await prefetch(page, "/sign-in", /\/sign-in\/_ebi\?/u);
		const payload = "GET /sign-in/_ebi?_ebi_key=sign-in%40%2Fsign-in fetch";

		expect(requests()).toStrictEqual([payload]);
		expect(page.url()).toBe(`${base("site-app-server")}/`);

		await untilLogin(page, 'a[href="/sign-in"]');

		// The prefetch kept no redirect, so the click asks again.
		expect(requests()).toStrictEqual([payload, payload, toLogin]);

		await page.close();
	});

	it("follows a loader's document redirect on a click, and not in a prefetch", async () => {
		const { page, requests } = await openWatched("/");
		await addLink(page, "/leave");
		await prefetch(page, "/leave", /\/leave\/_ebi\?/u);
		const payload = "GET /leave/_ebi?_ebi_key=leave%40%2Fleave fetch";

		expect(requests()).toStrictEqual([payload]);
		expect(page.url()).toBe(`${base("site-app-server")}/`);

		await Promise.all([page.waitForURL(/\/about$/u), page.click('a[href="/leave"]')]);

		// After the document, the new page loads its own scripts.
		expect(requests().slice(0, 3)).toStrictEqual([payload, payload, "GET /about document"]);

		await page.close();
	});

	it("lets the browser send a form whose submit button asks for a GET", async () => {
		const { page, requests } = await openWatched("/");
		await addForm(page, "/contact");
		await page.$eval("form button", (button) => {
			button.setAttribute("formmethod", "get");
		});
		await Promise.all([page.waitForURL(/\/contact\?/u), page.click("text=Post it")]);

		expect(requests()[0]).toBe("GET /contact?email=a%40example.com document");

		await page.close();
	});

	it("sends an action's redirect to another origin to the document", async () => {
		const { page, requests } = await openWatched("/");
		await addForm(page, "/sign-in");
		await untilLogin(page, "text=Post it");

		expect(requests()).toStrictEqual(["POST /sign-in fetch", toLogin]);

		await page.close();
	});
});

describe("site on Vercel", () => {
	it("the CDN serves each static page, and the function serves no page in the build", async () => {
		const response = await fetch(`${base("site-vercel")}/about`);

		expect(response.headers.get("x-vercel-test")).toBe("cdn");
		expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
		await expect(response.text()).resolves.toMatch(/<h1>About<\/h1>/u);
	});

	it("a prefetched navigation reaches only the CDN, and a cold PPR one calls the function for its hole", async () => {
		const { page, requests } = await openPage("site-vercel", "/");
		const answeredBy: string[] = [];
		page.on("response", (response) => {
			const url = new URL(response.url());
			answeredBy.push(`${url.pathname}${url.search} ${response.headers()["x-vercel-test"] ?? ""}`);
		});
		await hover(page, "/about");
		const prefetched = answeredBy.splice(0);
		const during = await requestsDuring(requests, async () => {
			await page.click('a[href="/about"]');
			await page.waitForSelector("h1:text('About')");
		});
		await coldClick(page, "/pricing");
		await page.waitForSelector("#region:text('Prices for')");
		await page.waitForLoadState("networkidle");
		await page.close();

		expect(prefetched).toStrictEqual([
			expect.stringMatching(/^\/assets\/ebi\/[\da-f]{16}\/about~40~2Fabout\.rsc cdn$/u),
		]);
		expect(during).toStrictEqual([]);
		expect(answeredBy.toSorted()).toStrictEqual([
			expect.stringMatching(/^\/assets\/ebi\/[\da-f]{16}\/pricing~40~2Fpricing\.rsc cdn$/u),
			"/pricing/_ebi?_ebi_key=pricing%40%2Fpricing function",
		]);
	});

	it("the function streams a partial prerender: the shell arrives before the hole", async () => {
		const hole = /Prices for (?:<!-- -->)?eu/u;
		const response = await fetch(`${base("site-vercel")}/pricing`, {
			headers: { "x-region": "eu", "x-hole-delay": "500" },
		});
		const reader = response.body?.getReader();
		const decoder = new TextDecoder();
		let body = "";
		let shellAt: number | undefined;
		let holeAt: number | undefined;
		for (let read = await reader?.read(); read != null && !read.done; read = await reader?.read()) {
			body += decoder.decode(read.value, { stream: true });
			shellAt ??= body.includes("Loading prices") ? performance.now() : undefined;
			holeAt ??= hole.test(body) ? performance.now() : undefined;
		}

		expect(response.headers.get("x-vercel-test")).toBe("function");
		expect(response.headers.get("x-ebi")).toBe("ppr");
		// Why a time: a buffered response gives the shell and the hole at once, in any split of chunks.
		expect((holeAt ?? 0) - (shellAt ?? Infinity)).toBeGreaterThan(400);
	});

	it("the function renders a page that imports a package, with no node_modules beside it", async () => {
		const response = await fetch(`${base("site-vercel")}/contact`);

		expect(response.headers.get("x-vercel-test")).toBe("function");
		expect(response.status).toBe(200);
		await expect(response.text()).resolves.toMatch(/Crawlers welcome/u);
	});

	it("the function runs a no-JS form action", async () => {
		const response = await fetch(`${base("site-vercel")}/contact`, {
			method: "POST",
			headers: { origin: base("site-vercel") },
			body: new URLSearchParams({ email: "a@example.com" }),
			redirect: "manual",
		});

		expect(response.headers.get("x-vercel-test")).toBe("function");
		expect(response.status).toBe(303);
		expect(response.headers.get("location")).toBe("/thanks");
	});
});

describe("mantle", () => {
	const darkCookie = "mantle-ui-theme=dark";

	/**
	 * A page with the dark theme cookie, and the errors and warnings that it logs. Why warnings too:
	 * React reports a hydration mismatch as a console error or a page error, and mantle warns in
	 * the console.
	 */
	async function openDark(path: string): Promise<{ page: Page; logged: string[] }> {
		const context = await browser.newContext();
		await context.addCookies([{ name: "mantle-ui-theme", value: "dark", url: base("mantle") }]);
		const page = await context.newPage();
		const logged: string[] = [];
		page.on("pageerror", (error) => logged.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error" || message.type() === "warning") {
				logged.push(message.text());
			}
		});
		// Why at the body: the theme script in the head has run, and the browser has not painted yet.
		await page.addInitScript(() => {
			new MutationObserver((_records, observer) => {
				if (document.body == null) {
					return;
				}
				observer.disconnect();
				Reflect.set(globalThis, "__firstPaint", {
					theme: document.documentElement.dataset.appliedTheme,
					background: getComputedStyle(document.body).backgroundColor,
				});
			}).observe(document, { childList: true, subtree: true });
		});
		await page.goto(base("mantle") + path, { waitUntil: "networkidle" });
		return { page, logged };
	}

	async function firstPaint(page: Page): Promise<{ theme: string; background: string }> {
		return page.evaluate(
			() => Reflect.get(globalThis, "__firstPaint") as { theme: string; background: string },
		);
	}

	it("after a navigation, the first Tab stop is mantle's skip link", async () => {
		const page = await browser.newPage();
		await page.goto(`${base("mantle")}/`, { waitUntil: "networkidle" });
		// Why a real click: it focuses the link, which stays in the nav after the navigation.
		await page.click('nav a[href="/account"]');
		await page.waitForSelector("h1:text('Account')");
		await page.keyboard.press("Tab");

		await expect(page.evaluate(() => document.activeElement?.textContent)).resolves.toMatch(
			/skip to main/iu,
		);

		await page.close();
	});

	it("the server renders the theme of the request's cookie", async () => {
		const response = await fetch(`${base("mantle")}/account`, {
			headers: { cookie: `session=secret; ${darkCookie}` },
		});
		const html = await response.text();
		const root = /<html[^>]*>/u.exec(html)?.[0] ?? "";

		expect(root).toContain('data-applied-theme="dark"');
		expect(root).toMatch(/class="[^"]*\bdark\b/u);
		// The loader sends only the theme cookie to the browser.
		expect(html).not.toContain("secret");

		const { page, logged } = await openDark("/account");

		await expect(firstPaint(page)).resolves.toMatchObject({ theme: "dark" });
		expect(logged).toStrictEqual([]);

		await page.context().close();
	});

	it("a server page renders a mantle Label that works before React runs", async () => {
		const { page, logged } = await openDark("/account");

		expect(logged).toStrictEqual([]);

		await page.context().close();

		// Why no JavaScript: the server HTML alone must hold the label and tie it to its input.
		const context = await browser.newContext({ javaScriptEnabled: false });
		const noScript = await context.newPage();
		await noScript.goto(`${base("mantle")}/account`);
		await noScript.click("label[for=email]");

		await expect(noScript.evaluate(() => document.activeElement?.id)).resolves.toBe("email");

		await context.close();
	});

	it("a prerendered page paints the cookie's theme before first paint", async () => {
		const response = await fetch(`${base("mantle")}/`);

		// The build has no cookie, so the static HTML is light, and the theme script must fix it.
		expect(response.headers.get("x-static")).toBe("1");
		await expect(response.text()).resolves.toContain('data-applied-theme="light"');

		const light = await browser.newPage();
		await light.goto(`${base("mantle")}/`, { waitUntil: "networkidle" });
		const lightBackground = await light.evaluate(
			() => getComputedStyle(document.body).backgroundColor,
		);
		await light.close();

		const { page, logged } = await openDark("/");
		const darkBackground = await page.evaluate(
			() => getComputedStyle(document.body).backgroundColor,
		);

		expect(darkBackground).not.toBe(lightBackground);
		await expect(firstPaint(page)).resolves.toStrictEqual({
			theme: "dark",
			background: darkBackground,
		});
		expect(logged).toStrictEqual([]);

		await page.context().close();
	});

	it("mantle.css styles the components, and Tailwind styles the app", async () => {
		const { page } = await openPage("mantle", "/");
		const styles = await page.evaluate(() => {
			const style = (selector: string) => {
				const element = document.querySelector(selector);
				return element == null ? null : getComputedStyle(element);
			};
			return {
				button: style("#primary")?.backgroundColor,
				buttonRadius: style("#primary")?.borderTopLeftRadius,
				icon: style("#icon")?.width,
				navDisplay: style("nav")?.display,
				navGap: style("nav")?.columnGap,
				title: style("#title")?.fontSize,
			};
		});

		expect(styles.button).not.toMatch(/^(?:transparent|rgba\(0, 0, 0, 0\))$/u);
		expect(styles.buttonRadius).not.toBe("0px");
		expect(styles.icon).not.toBe("auto");
		expect(styles).toMatchObject({ navDisplay: "flex", navGap: "16px", title: "24px" });

		await page.close();
	});

	it("a forced-theme page is a static file that paints dark with any cookie", async () => {
		const response = await fetch(`${base("mantle")}/brand`, {
			headers: { cookie: "mantle-ui-theme=light" },
		});
		const root = /<html[^>]*>/u.exec(await response.text())?.[0] ?? "";

		expect(response.headers.get("x-static")).toBe("1");
		expect(root).toContain('data-applied-theme="dark"');

		const context = await browser.newContext();
		await context.addCookies([{ name: "mantle-ui-theme", value: "light", url: base("mantle") }]);
		const page = await context.newPage();
		const logged: string[] = [];
		page.on("pageerror", (error) => logged.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error" || message.type() === "warning") {
				logged.push(message.text());
			}
		});
		await page.goto(`${base("mantle")}/brand`, { waitUntil: "networkidle" });

		await expect(
			page.evaluate(() => [
				document.documentElement.dataset.appliedTheme,
				document.documentElement.classList.contains("dark"),
			]),
		).resolves.toStrictEqual(["dark", true]);
		expect(logged).toStrictEqual([]);

		await context.close();
	});

	it("contexts reach a client island, and the theme survives a client navigation", async () => {
		const { page, logged } = await openDark("/");
		const documents: string[] = [];
		page.on("request", (request) => {
			if (request.resourceType() === "document") {
				documents.push(request.url());
			}
		});

		await page.hover("#tooltip-trigger");

		await expect(page.getByRole("tooltip").textContent()).resolves.toBe("The theme is dark");

		await page.click("#theme-light");
		await page.waitForFunction(() => document.documentElement.dataset.appliedTheme === "light");
		const cookies = await page.context().cookies();

		expect(cookies.find((cookie) => cookie.name === "mantle-ui-theme")?.value).toBe("light");

		await hover(page, "/account");
		await page.click('a[href="/account"]');
		await page.waitForSelector("#title:text('Account')");

		// The island's context and `<html>` both keep the theme.
		await expect(
			page.evaluate(() => [
				document.querySelector("#theme")?.textContent,
				document.documentElement.dataset.appliedTheme,
				document.documentElement.classList.contains("light"),
			]),
		).resolves.toStrictEqual(["light", "light", true]);
		expect(documents).toStrictEqual([]);
		expect(logged).toStrictEqual([]);

		await page.context().close();
	});
});

describe("mdx", () => {
	it("a .mdx route and a .mdx import ship none of their content in a script", () => {
		const assets = join(fixturesDirectory, "mdx", "build", "client", "assets");
		const code = readdirSync(assets)
			.filter((file) => file.endsWith(".js"))
			.map((file) => readFileSync(join(assets, file), "utf8"))
			.join("\n");

		expect(code).not.toContain("This sentence renders on the server");
		expect(code).not.toContain("An imported MDX file");
	});

	it("meta reads the frontmatter, and the map's server component renders the heading", async () => {
		const { page } = await openPage("mdx", "/post");

		await expect(page.title()).resolves.toBe("Release notes");
		await expect(page.getAttribute('meta[name="description"]', "content")).resolves.toBe(
			"What changed this week",
		);
		await expect(page.textContent("h1.mdx-heading")).resolves.toBe("Release notes");

		await page.close();
	});

	it("a client component in the map hydrates", async () => {
		const { page } = await openPage("mdx", "/post");
		await page.click("#counter");

		await expect(page.textContent("#counter")).resolves.toBe("count 1");

		await page.close();
	});

	it("a .mdx import renders on a dynamic page, with the same map", async () => {
		const { page } = await openPage("mdx", "/");

		await expect(page.textContent("h1.mdx-heading")).resolves.toBe("Home");

		await page.close();
	});
});
