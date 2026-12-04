// End-to-end checks of the two fixture apps in a real browser: static pages, partial prerendering,
// forms with and without JavaScript, and the number of requests that each navigation makes.
// Run `pnpm run build`, then `pnpm run test:fixtures`. In CI, run `pnpm exec playwright install chromium` too; elsewhere,
// `EBI_CHROME` can name a Chrome binary.
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo, Server, Socket } from "node:net";
import { join } from "node:path";

import { chromium } from "playwright";
import type { Browser, Page, Request } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildFixture, fixturesDirectory, serveFixture } from "./harness.ts";
import type { Served } from "./harness.ts";

let browser: Browser;
const servers: Record<string, Served> = {};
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
	const [site, app, onAppServer, errors, onVercel, mantle] = await Promise.all([
		serveFixture("site"),
		serveFixture("app"),
		serveFixture("site-app-server"),
		serveFixture("errors"),
		serveFixture("site-vercel"),
		serveFixture("mantle"),
	]);
	servers.site = site;
	servers.errors = errors;
	servers.mantle = mantle;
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

type Fixture = "site" | "app" | "site-app-server" | "errors" | "site-vercel" | "mantle";

function base(name: Fixture): string {
	const server = servers[name];
	if (server == null) {
		throw new Error(`the ${name} fixture is not served`);
	}
	return server.url;
}

/**
 * A fresh page and a list of the paths that it requests from the fixture's origin. Why not a request
 * with `Purpose: prefetch`: idle starts it on its own clock, and a check of it asserts it apart.
 */
async function openPage(
	name: Fixture,
	path: string,
	storage: Record<string, string> = {},
): Promise<{ page: Page; requests: string[] }> {
	const page = await browser.newPage();
	await page.addInitScript((items) => {
		for (const [key, value] of Object.entries(items)) {
			localStorage.setItem(key, value);
		}
	}, storage);
	const requests: string[] = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.origin === base(name) && request.headers().purpose !== "prefetch") {
			requests.push(url.pathname + url.search);
		}
	});
	await page.goto(base(name) + path, { waitUntil: "networkidle" });
	return { page, requests };
}

/**
 * Opens `/store`, which boots React at idle, and waits for the boot. Why: a page with no reason to
 * boot swaps HTML, so a test of the React router must start on a page that boots.
 */
async function openBooted(name: Fixture): Promise<{ page: Page; requests: string[] }> {
	const opened = await openPage(name, "/store", { theme: "dark" });
	await opened.page.waitForSelector("#stored-theme:text-is('dark')");
	return opened;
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

/** The requests that `action` makes. */
async function requestsDuring(requests: string[], action: () => Promise<void>): Promise<string[]> {
	const start = requests.length;
	await action();
	return requests.slice(start);
}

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

	it("a static page comes from the client build", async () => {
		const response = await fetch(`${base("site")}/`);

		expect(response.headers.get("x-static")).toBe("1");
		await expect(response.text()).resolves.toMatch(/<h1>Home<\/h1>/u);
	});

	it("a prerender reads the values in the app's .env files", async () => {
		const response = await fetch(`${base("site")}/thanks`);

		expect(response.headers.get("x-static")).toBe("1");
		await expect(response.text()).resolves.toContain('<p id="site-name">Fixture Site</p>');
	});

	it("a prerendered resource is a file in the client build", async () => {
		const response = await fetch(`${base("site")}/feed.xml`);

		expect(response.headers.get("x-static")).toBe("1");
		await expect(response.text()).resolves.toBe(
			"<rss><channel><title>Fixture</title></channel></rss>",
		);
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

		expect(requests.some((path) => path.startsWith("/_ebi/rsc"))).toBe(false);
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

	it("a component that compares the location during render sees one change for each navigation", async () => {
		const { page } = await openBooted("site");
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

	it("a page that reads an external store boots React at idle and shows the stored value", async () => {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			localStorage.setItem("theme", "dark");
		});
		await page.goto(`${base("site")}/store`, { waitUntil: "networkidle" });
		const modes = await page.$$eval('meta[name="ebi-boot"]', (metas) =>
			metas.map((meta) => meta.getAttribute("content")),
		);

		expect(Math.max(...modes.map(Number))).toBe(2);
		await expect(
			page.waitForSelector("#stored-theme:text-is('dark')", { timeout: 5000 }),
		).resolves.not.toBeNull();

		await page.close();
	});

	it("a cold navigation to a partial prerender fetches its shell and its hole", async () => {
		const { page, requests } = await openPage("site", "/");
		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/pricing");
			await page.waitForSelector("#region:text('Prices for')");
		});

		// One request: the page's HTML, with its holes filled, from the endpoint that auth treats as
		// data. The page boots no React.
		expect(during).toStrictEqual(["/_ebi/rsc?path=%2Fpricing&document"]);

		await page.close();
	});

	it("back to a partial prerender that the visitor left before its hole came fills the hole", async () => {
		const { page } = await openPage("site", "/");
		await page.evaluate(() => {
			document.body.insertAdjacentHTML("beforeend", '<a href="/contact">Contact</a>');
		});
		// Why the delay: the visitor must leave the page before its hole comes.
		await page.route("**/_ebi/rsc?path=%2Fpricing*", async (route) => {
			await page.waitForTimeout(300);
			await route.continue();
		});
		await coldClick(page, "/pricing");
		await page.waitForSelector("h1:text('Pricing')");
		await coldClick(page, "/contact");
		await page.waitForSelector("#subscribed");
		// Why the wait: the hole comes while the visitor is away, so the page drops it.
		await page.waitForTimeout(600);
		await page.unroute("**/_ebi/rsc?path=%2Fpricing*");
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

	it("back after an action fetches the page again and shows the new data", async () => {
		const { page, requests } = await openBooted("site");
		await coldClick(page, "/contact");
		await page.waitForSelector("#subscribed:text('not subscribed')");
		await page.fill("input[name=email]", "a@example.com");
		await page.click("button[type=submit]");
		await page.waitForSelector("h1:text('Thanks')");
		const during = await requestsDuring(requests, async () => {
			await page.goBack();
			await page.waitForSelector("#subscribed:text-is('subscribed')");
		});

		expect(during).toStrictEqual(["/_ebi/rsc?path=%2Fcontact&keys=contact%40%2Fcontact"]);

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
			const { page } = await openBooted("site");
			await coldClick(page, "/contact");
			await page.waitForSelector("input[name=email]");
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
	it("a page with no event handler loads one script and no React, until the tab wakes", async () => {
		const { page, requests } = await openPage("app", "/endpoints");
		const scripts = (): string[] => requests.filter((path) => path.endsWith(".js"));

		expect(scripts()).toHaveLength(1);

		// The page's query refetches on focus, so focus boots React.
		await page.evaluate(() => {
			dispatchEvent(new Event("focus"));
		});
		await page.waitForLoadState("networkidle");

		expect(scripts().some((path) => path.includes("/boot-"))).toBe(true);
		expect(requests.filter((path) => path.startsWith("/api/"))).toStrictEqual([]);

		await page.close();
	});

	it("a suspending client route with no Suspense boundary runs its query once", async () => {
		const { page } = await openPage("app", "/live");
		// Why focus: the page has no event handler, so React boots only when the tab wakes.
		await page.evaluate(() => {
			dispatchEvent(new Event("focus"));
		});
		await page.waitForFunction(() => Reflect.get(globalThis, "liveCalls") != null);
		await page.waitForSelector("#live:text('live data')");
		await page.waitForTimeout(500);
		const onLoad = await page.evaluate(() => Reflect.get(globalThis, "liveCalls") as number);

		// Why `/endpoints` and focus: the router handles the click only once React boots, and that page
		// boots on wake.
		await page.goto(`${base("app")}/endpoints`);
		await page.evaluate(() => {
			dispatchEvent(new Event("focus"));
		});
		await page.waitForLoadState("networkidle");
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
		const response = await fetch(`${base("app")}/_ebi/rsc?path=%2Fusage`, {
			headers: { cookie: "session=abc" },
		});

		expect(response.headers.get("content-type")).toContain("text/x-component");
		expect(response.headers.getSetCookie()).toStrictEqual([
			"session=abcx; Path=/; HttpOnly",
			"seen=usage; Path=/",
		]);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
	});

	it("a redirect in a navigation payload keeps its Set-Cookie", async () => {
		const response = await fetch(`${base("app")}/_ebi/rsc?path=%2Fusage%3Fleave`);

		await expect(response.text()).resolves.toContain("/endpoints");
		expect(response.headers.getSetCookie()).toStrictEqual(["left=usage; Path=/"]);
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

	it("an instant navigation keeps an input in a boundary that has not hydrated", async () => {
		const page = await browser.newPage();
		// The note suspends until the test opens this gate, so its boundary stays dehydrated.
		await page.addInitScript(() => {
			Reflect.set(
				globalThis,
				"ebiNoteGate",
				new Promise((resolve) => {
					Reflect.set(globalThis, "ebiOpenNote", resolve);
				}),
			);
		});
		await page.goto(`${base("app")}/hydrate/one`);
		await page.fill("#note", "kept");
		await hover(page, "/hydrate/two");
		await page.click('a[href="/hydrate/two"]');
		await page.evaluate(() => {
			(Reflect.get(globalThis, "ebiOpenNote") as () => void)();
		});
		await page.waitForSelector("#hydrate-page:text('Page two')");
		await page.waitForSelector("label:text('/hydrate/two')");

		await expect(page.inputValue("#note")).resolves.toBe("kept");

		await page.close();
	});

	it("an instant navigation keeps the old page while a lazy child of the new page loads", async () => {
		const { page } = await openPage("app", "/hydrate/one");
		await page.evaluate(() => {
			const gate = new Promise((resolve) => {
				Reflect.set(globalThis, "ebiOpen", () => {
					resolve({ default: () => null });
				});
			});
			Reflect.set(globalThis, "ebiGate", gate);
		});
		await hover(page, "/hydrate/lazy");
		await page.click('a[href="/hydrate/lazy"]');
		await page.evaluate(async () => {
			await new Promise((resolve) => {
				setTimeout(resolve, 100);
			});
		});

		await expect(page.locator("#hydrate-loading").isVisible()).resolves.toBe(false);
		await expect(page.locator("#hydrate-page").isVisible()).resolves.toBe(true);

		await page.evaluate(() => {
			(Reflect.get(globalThis, "ebiOpen") as () => void)();
		});
		await page.locator("#lazy-page").waitFor({ state: "visible" });
		await page.close();
	});

	it("an instant navigation keeps one location object until the URL changes", async () => {
		const { page } = await openPage("app", "/hydrate/one");
		await hover(page, "/hydrate/two");
		await page.click('a[href="/hydrate/two"]');
		await page.locator("#hydrate-page:text('Page two')").waitFor({ state: "visible" });
		const effects = async (): Promise<unknown> =>
			page.evaluate((): unknown => Reflect.get(globalThis, "ebiLocationEffects"));
		const after = await effects();
		// A hover changes the hidden page, not the page on screen.
		await hover(page, "/hydrate/lazy");

		await expect(effects()).resolves.toBe(after);

		await page.close();
	});

	it("a hidden page goes when its prefetch expires, and a later click renders fresh", async () => {
		const page = await browser.newPage();
		await page.clock.install();
		await page.goto(`${base("app")}/hydrate/one`, { waitUntil: "networkidle" });
		const settle = async (): Promise<void> => {
			await page.clock.runFor(100);
			await page.waitForLoadState("networkidle");
			await page.clock.runFor(100);
		};
		await page.hover('a[href="/hydrate/now"]');
		await settle();
		const hidden = await page.locator("#hydrate-now").textContent();
		// An intent on the page on screen starts no prefetch.
		await page.hover('a[href="/hydrate/one"]');
		await settle();
		// Past the 30 s limit on a prefetch's age.
		await page.clock.runFor(31_000);
		await page.click('a[href="/hydrate/now"]');
		await settle();
		await page.locator("#hydrate-now").waitFor({ state: "visible" });

		await expect(page.locator("#hydrate-now").textContent()).resolves.not.toBe(hidden);

		await page.close();
	});

	it("an instant navigation leaves focus where a transition leaves it", async () => {
		const focusAfter = async (prefetched: boolean): Promise<string> => {
			const { page } = await openPage("app", "/endpoints");
			if (prefetched) {
				await hover(page, "/hydrate/one");
				await page.click('a[href="/hydrate/one"]');
			} else {
				await page.focus('a[href="/hydrate/one"]');
				await coldClick(page, "/hydrate/one");
			}
			await page.locator("#hydrate-page").waitFor({ state: "visible" });
			const focused = await page.evaluate(() => document.activeElement?.tagName ?? "none");
			await page.close();
			return focused;
		};

		await expect(focusAfter(true)).resolves.toBe(await focusAfter(false));
	});

	it("a prefetched navigation shows only the new page, with its URL and handle", async () => {
		const { page } = await openPage("app", "/endpoints");
		await page.evaluate(() => {
			document
				.querySelector("nav")
				?.insertAdjacentHTML("beforeend", '<a href="/crumbs/client">Client crumbs</a>');
		});
		await hover(page, "/crumbs/client");
		await page.click('a[href="/crumbs/client"]');
		await page.locator("text=Client crumb").first().waitFor({ state: "visible" });

		expect(new URL(page.url()).pathname).toBe("/crumbs/client");
		await expect(page.locator("#endpoints").count()).resolves.toBe(0);
		// Why not zero hidden pages: the pointer now rests on a link of the new page, a new intent.
		await expect(page.locator("#crumbs").count()).resolves.toBe(1);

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
		// Why focus: the page boots React on wake, and this checks the React router's prefetch. Why the
		// wait: React hydrates after the boot chunk loads, and a link added before that is a mismatch
		// that React removes. The only sign of the hydration is React's own key on the node.
		await page.evaluate(() => {
			dispatchEvent(new Event("focus"));
		});
		await page.waitForFunction(() => {
			const nav = document.querySelector("nav");
			return nav != null && Object.keys(nav).some((key) => key.startsWith("__reactFiber$"));
		});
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

		expect(during).toStrictEqual(["/_ebi/rsc?path=%2Fusage&keys=usage%40%2Fusage"]);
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
		await page.route("**/_ebi/rsc?path=%2Fusage*", async (route) => {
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

		expect(during).toStrictEqual(["/_ebi/rsc?path=%2Fusage&document"]);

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

		expect(during).toStrictEqual(["/_ebi/rsc?path=%2Fdocs%2Fmissing&document"]);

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
	});

	it("serves a static page from the client build, as brotli", async () => {
		const response = await fetch(`${base("site-app-server")}/about`, {
			headers: { "accept-encoding": "br" },
		});

		expect(response.headers.get("content-encoding")).toBe("br");
		expect(response.headers.get("cache-control")).toContain("public");
		await expect(response.text()).resolves.toMatch(/<h1>About<\/h1>/u);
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
			navigationPayload: await cacheControl("/_ebi/rsc?path=%2Fcontact&keys=contact%40%2Fcontact"),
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
		const answer = async (path: string): Promise<string> => {
			const response = await fetch(`${at}${path}`);
			return `${response.status} ${response.headers.get("cache-control") ?? "none"}`;
		};

		expect({
			document: await answer("/gone"),
			navigation: await answer("/_ebi/rsc?path=%2Fgone&keys=gone%40%2Fgone"),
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

	it("with no React, idle prefetches the static pages in view, marks them as prefetches, and the click makes no request", async () => {
		const page = await browser.newPage();
		const sent: Request[] = [];
		const requests: string[] = [];
		page.on("request", (request) => {
			sent.push(request);
			const url = new URL(request.url());
			requests.push(url.pathname + url.search);
		});
		await page.goto(`${base("site-app-server")}/`);
		await page.waitForFunction(
			() =>
				(performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter(
					(entry) => /\/(?:about|dark)$/u.test(entry.name) && entry.responseEnd > 0,
				).length === 2,
		);
		const idle = sent
			.filter((request) => !request.isNavigationRequest())
			.map((request) => `${new URL(request.url()).pathname} ${request.headers().purpose ?? ""}`)
			.filter((line) => !line.includes("/assets/"))
			.toSorted();

		// The static pages in view, and no page that a server renders (`/pricing`, `/contact`).
		expect(idle).toStrictEqual(["/about prefetch", "/dark prefetch"]);

		const during = await requestsDuring(requests, async () => {
			await coldClick(page, "/about");
			await page.waitForSelector("h1:text('About')");
		});
		await page.close();

		const log = servers["site-app-server"]?.output?.() ?? "";

		expect(during).toStrictEqual([]);
		expect(log).toMatch(
			/"http\.purpose":"prefetch"[^\n]*"\/about"|"\/about"[^\n]*"http\.purpose":"prefetch"/u,
		);
	});

	it("with no React and Save-Data, idle prefetches nothing", async () => {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "connection", { value: { saveData: true } });
		});
		const pages: string[] = [];
		page.on("request", (request) => {
			const { pathname } = new URL(request.url());
			if (!pathname.startsWith("/assets/")) {
				pages.push(pathname);
			}
		});
		await page.goto(`${base("site-app-server")}/`, { waitUntil: "networkidle" });
		await page.waitForTimeout(500);
		await page.close();

		expect(pages).toStrictEqual(["/"]);
	});

	it("with no React, a press on a link with no click stays on the page", async () => {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "connection", { value: { saveData: true } });
		});
		await page.goto(`${base("site-app-server")}/`, { waitUntil: "networkidle" });
		const started = page.waitForRequest((request) => request.url().includes("path=%2Fcontact&"));
		const box = await page.locator('a[href="/contact"]').boundingBox();
		await page.mouse.move((box?.x ?? 0) + 2, (box?.y ?? 0) + 2);
		await page.mouse.down();
		await started;
		// Why a move off the link: the release is not on it, so no click follows.
		await page.mouse.move(5, 400);
		await page.mouse.up();
		await page.waitForTimeout(300);

		expect(new URL(page.url()).pathname).toBe("/");
		await expect(page.textContent("h1")).resolves.toBe("Home");

		await page.close();
	});

	it("with React, idle loads the static pages in view, so a cold click makes no request, also after a click", async () => {
		const { page, requests } = await openBooted("site-app-server");
		await page.waitForLoadState("networkidle");
		// Why this wait: idle runs again after the click, for the links of the new page.
		const again = page.waitForRequest(
			(request) =>
				request.headers().purpose === "prefetch" && request.url().endsWith("dark~40~2Fdark.rsc"),
		);
		const first = await requestsDuring(requests, async () => {
			await coldClick(page, "/about");
			await page.waitForSelector("h1:text('About')");
		});
		await (await again).response();
		const second = await requestsDuring(requests, async () => {
			await coldClick(page, "/dark");
			await page.waitForURL((url) => url.pathname === "/dark");
			await page.waitForLoadState("networkidle");
		});

		expect({ first, second }).toStrictEqual({ first: [], second: [] });

		await page.close();
	});

	it("with React, a press on a link with no click aborts its fetch and stays on the page", async () => {
		const { page } = await openBooted("site-app-server");
		const contact = (request: Request): boolean => request.url().includes("path=%2Fcontact&");
		// Why no answer: a local server answers before the pointer moves, and then nothing is left to abort.
		await page.route("**/_ebi/rsc?path=%2Fcontact*", async () => new Promise<void>(() => {}));
		const started = page.waitForRequest(contact);
		const aborted = page.waitForEvent("requestfailed", contact);
		const box = await page.locator('a[href="/contact"]').boundingBox();
		await page.mouse.move((box?.x ?? 0) + 2, (box?.y ?? 0) + 2);
		await page.mouse.down();
		await started;
		// Why a move off the link: the release is not on it, so no click follows.
		await page.mouse.move(5, 400);
		await page.mouse.up();

		await expect(aborted).resolves.toBeDefined();
		expect(new URL(page.url()).pathname).toBe("/store");

		await page.close();
	});

	it("with no React, marks the link of a navigation in flight, and back shows it at rest", async () => {
		const { page } = await openPage("site-app-server", "/");
		let release = (): void => undefined;
		const released = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route("**/_ebi/rsc?path=%2Fcontact*", async (route) => {
			await released;
			await route.fallback();
		});
		const link = page.locator('a[href="/contact"]');
		const marks = async (): Promise<(string | null | undefined)[]> =>
			link.evaluate((element) => [element.dataset.pending, element.getAttribute("aria-busy")]);
		await coldClick(page, "/contact");

		await expect.poll(marks).toStrictEqual(["", "true"]);

		release();
		await page.waitForURL((url) => url.pathname === "/contact");
		await page.goBack();
		await page.waitForURL((url) => url.pathname === "/");

		await expect(marks()).resolves.toStrictEqual([undefined, null]);

		await page.close();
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
		const { page } = await openBooted("site-app-server");
		await coldClick(page, "/about");
		await page.waitForSelector("h1:text('About')");
		// Why the resource list: idle may have fetched the file before the click.
		const files = await page.evaluate(() =>
			performance
				.getEntriesByType("resource")
				.map((entry) => new URL(entry.name).pathname)
				.filter((path) => /^\/assets\/ebi\/[\da-f]{16}\/about/u.test(path)),
		);
		await page.close();

		expect(files).toHaveLength(1);

		const segment = await fetch(`${base("site-app-server")}${files[0] ?? ""}`);

		expect(segment.status).toBe(200);
		expect(segment.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
	});
});

describe("theme on a page swap", () => {
	/** The theme state on `<html>`, and whether the document is the one the test opened. */
	async function themeOf(page: Page): Promise<string> {
		return page.evaluate(() => {
			const root = document.documentElement;
			const forced: unknown = Reflect.get(root, "forcedTheme");
			return `${root.className || "-"} ${root.dataset.theme ?? "-"} ${typeof forced === "string" ? forced : "-"} ${root.dataset.forced ?? "-"}`;
		});
	}
	const dark = "dark dark dark dark";
	const light = "- light - -";

	it("forced, plain, and forced again: the state on <html> is the page's, with no CSP violation", async () => {
		for (const [start, steps] of [
			["/contact", ["/dark", "/about", "/dark/live", "/"]],
			["/", ["/dark", "/about", "/dark/live", "/contact"]],
			["/dark/live", ["/", "/dark", "/contact", "/dark/live"]],
		] as const) {
			const page = await browser.newPage();
			const violations: string[] = [];
			page.on("console", (message) => {
				if (message.text().includes("Content Security Policy")) {
					violations.push(message.text());
				}
			});
			await page.goto(base("site-app-server") + start, { waitUntil: "networkidle" });
			const seen: string[] = [await themeOf(page)];
			for (const step of steps) {
				await coldClick(page, step);
				await page.waitForURL((url) => url.pathname === step);
				await page.waitForLoadState("networkidle");
				seen.push(await themeOf(page));
			}
			await page.goBack();
			await page.waitForLoadState("networkidle");
			seen.push(await themeOf(page));
			await page.goForward();
			await page.waitForLoadState("networkidle");
			seen.push(await themeOf(page));
			const theme = (path: string): string => (path.startsWith("/dark") ? dark : light);
			const last = steps.at(-1) ?? "";
			const beforeLast = steps.at(-2) ?? "";

			expect({ start, seen, violations }).toStrictEqual({
				start,
				seen: [theme(start), ...steps.map((step) => theme(step)), theme(beforeLast), theme(last)],
				violations: [],
			});

			await page.close();
		}
	});
});

describe("auth on app-server", () => {
	const login = "https://login.example.test/";
	const toLogin = `GET ${login} document`;

	/** The request that a redirect chain starts with. */
	const first = (sent: Request): Request => {
		const from = sent.redirectedFrom();
		return from == null ? sent : first(from);
	};
	/** The path of the request that marks when the old page's timers ran. See `untilLogin`. */
	const settled = "/settled";

	/**
	 * A fixture page, and a function that lists each request that it made since, on any origin, as
	 * `METHOD where kind`. Why its own list: `openPage` records only the fixture's origin, and a login
	 * request must show. With `boot`, it waits until `/store` boots React, so the router navigates.
	 */
	async function openWatched(
		path: string,
		{ boot = true }: { boot?: boolean } = {},
	): Promise<{ page: Page; requests: () => string[] }> {
		const { page } = await openPage("site-app-server", path, { theme: "dark" });
		if (boot) {
			await page.waitForSelector("#stored-theme:text-is('dark')");
		}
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

	const contactPayload = "GET /_ebi/rsc?path=%2Fcontact&keys=contact%40%2Fcontact fetch";
	const contactDocument = "/_ebi/rsc?path=%2Fcontact&document";

	it("with no React, a prefetch neither keeps nor follows a 401 or a redirect, and the click loads the document", async () => {
		for (const session of ["ended", "moved"] as const) {
			const { page, requests: all } = await openWatched("/", { boot: false });
			// Why without assets: the runtime fetches the list of static pages, a build file, on intent.
			const requests = (): string[] => all().filter((request) => !request.includes(" /assets/"));
			await setSession(page, session);
			// Why the response, not `prefetch`: the runtime drops a 401 unread, so it never finishes.
			const answered = page.waitForResponse((response) => response.url().endsWith(contactDocument));
			await page.hover('a[href="/contact"]');
			await answered;

			expect({ session, requests: requests() }).toStrictEqual({
				session,
				requests: [`GET ${contactDocument} fetch`],
			});
			expect(page.url()).toBe(`${base("site-app-server")}/`);

			await untilLogin(page, 'a[href="/contact"]');

			expect(requests()).toStrictEqual([
				`GET ${contactDocument} fetch`,
				"GET /contact document",
				toLogin,
			]);

			await page.close();
		}
	});

	it("with no React, a form posts as a document, and its 401 redirect goes to the login page", async () => {
		const { page, requests } = await openWatched("/contact", { boot: false });
		await setSession(page, "ended");
		await page.fill('input[name="email"]', "a@example.com");
		await untilLogin(page, 'button[type="submit"]');

		expect(requests()).toStrictEqual(["POST /contact document", toLogin]);

		await page.close();
	});

	it("loads the document of a link whose payload gets a 401, and keeps no prefetch of it", async () => {
		const { page, requests } = await openWatched("/store");
		await setSession(page, "ended");
		await prefetch(page, "/contact", /\/_ebi\/rsc\?path=%2Fcontact&/u);

		expect(requests()).toStrictEqual([contactPayload]);
		expect(page.url()).toBe(`${base("site-app-server")}/store`);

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
		const { page, requests } = await openWatched("/store");
		await setSession(page, "moved");
		await prefetch(page, "/contact", /\/_ebi\/rsc\?path=%2Fcontact&/u);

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
		// Why the path: only the segment files get the redirect, so the page and its payloads load. Idle
		// fetches the file of `/about`, which the viewport links to, and gets the redirect.
		await browser.contexts()[0]?.clearCookies();
		const page = await browser.newPage();
		await page
			.context()
			.addCookies([{ name: "session", value: "moved", domain: "127.0.0.1", path: "/assets/ebi/" }]);
		const files: string[] = [];
		page.on("request", (request) => {
			if (request.url().includes("/assets/ebi/") && request.url().includes("about")) {
				files.push(request.url());
			}
		});
		await page.goto(`${base("site-app-server")}/store`, { waitUntil: "networkidle" });
		await page.waitForSelector("#stored-theme");
		await page.waitForLoadState("networkidle");
		const asked = page.waitForRequest((request) =>
			request.url().includes("/_ebi/rsc?path=%2Fabout&"),
		);
		await page.hover('a[href="/about"]');
		await asked;

		// The file got the redirect, so the hover asks the server; nothing follows the redirect.
		expect(files.some((url) => url.startsWith(login))).toBe(false);
		expect(files.filter((url) => url.endsWith("about~40~2Fabout.rsc"))).toHaveLength(1);
		expect(page.url()).toBe(`${base("site-app-server")}/store`);

		await page.close();
	});

	it("loads the document of a PPR page whose holes get a 401", async () => {
		const { page, requests } = await openWatched("/store");
		// Why `hover`: idle may hold the shell's file already, so the hover can make no request.
		await hover(page, "/pricing");
		await setSession(page, "ended");
		const start = requests().length;
		await untilLogin(page, 'a[href="/pricing"]');

		expect(requests().slice(start)).toStrictEqual([
			expect.stringMatching(/^GET \/_ebi\/rsc\?path=%2Fpricing&\S+ fetch$/u),
			"GET /pricing document",
			toLogin,
		]);

		await page.close();
	});

	it("loads the form's target as a document when its action gets a 401", async () => {
		const { page, requests } = await openWatched("/store");
		await addForm(page, "/contact");
		await setSession(page, "ended");
		await untilLogin(page, "text=Post it");

		// The action did not run, and does not run again: the document load is a GET.
		expect(requests()).toStrictEqual(["POST /contact fetch", "GET /contact document", toLogin]);

		await page.close();
	});

	it("loads the document of a page with a fragment whose action gets a 401", async () => {
		const { page, requests } = await openWatched("/store#email");
		// Why an empty target: the form posts to the page's own URL, which has the fragment.
		await addForm(page, "");
		await setSession(page, "ended");
		await untilLogin(page, "text=Post it");

		expect(requests()).toStrictEqual(["POST /store fetch", "GET /store document", toLogin]);

		await page.close();
	});

	it("loads the form's target as a document when middleware redirects its action", async () => {
		const { page, requests } = await openWatched("/store");
		await addForm(page, "/contact");
		await setSession(page, "moved");
		await untilLogin(page, "text=Post it");

		// Why a GET: the redirect does not show that the action did not run, so it must not run again.
		expect(requests()).toStrictEqual(["POST /contact fetch", "GET /contact document", toLogin]);

		await page.close();
	});

	it("sends a loader's redirect to another origin to the document, and a prefetch does not follow it", async () => {
		const { page, requests } = await openWatched("/store");
		await addLink(page, "/sign-in");
		await prefetch(page, "/sign-in", /\/_ebi\/rsc\?path=%2Fsign-in&/u);
		const payload = "GET /_ebi/rsc?path=%2Fsign-in&keys=sign-in%40%2Fsign-in fetch";

		expect(requests()).toStrictEqual([payload]);
		expect(page.url()).toBe(`${base("site-app-server")}/store`);

		await untilLogin(page, 'a[href="/sign-in"]');

		// The prefetch kept no redirect, so the click asks again.
		expect(requests()).toStrictEqual([payload, payload, toLogin]);

		await page.close();
	});

	it("follows a loader's document redirect on a click, and not in a prefetch", async () => {
		const { page, requests } = await openWatched("/store");
		await addLink(page, "/leave");
		await prefetch(page, "/leave", /\/_ebi\/rsc\?path=%2Fleave&/u);
		const payload = "GET /_ebi/rsc?path=%2Fleave&keys=leave%40%2Fleave fetch";

		expect(requests()).toStrictEqual([payload]);
		expect(page.url()).toBe(`${base("site-app-server")}/store`);

		await Promise.all([page.waitForURL(/\/about$/u), page.click('a[href="/leave"]')]);

		// After the document, the new page loads its own scripts.
		expect(requests().slice(0, 3)).toStrictEqual([payload, payload, "GET /about document"]);

		await page.close();
	});

	it("lets the browser send a form whose submit button asks for a GET", async () => {
		const { page, requests } = await openWatched("/store");
		await addForm(page, "/contact");
		await page.$eval("form button", (button) => {
			button.setAttribute("formmethod", "get");
		});
		await Promise.all([page.waitForURL(/\/contact\?/u), page.click("text=Post it")]);

		expect(requests()[0]).toBe("GET /contact?email=a%40example.com document");

		await page.close();
	});

	it("sends an action's redirect to another origin to the document", async () => {
		const { page, requests } = await openWatched("/store");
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
		const { page, requests } = await openBooted("site-vercel");
		const answeredBy: string[] = [];
		// Why after idle: idle loads the static files that the viewport links to, `/about` and `/pricing`
		// among them, from the CDN.
		await page.waitForLoadState("networkidle");
		// Why not a prefetch: idle runs again after each click, for the new page's links.
		page.on("response", (response) => {
			const url = new URL(response.url());
			if (response.request().headers().purpose !== "prefetch") {
				answeredBy.push(
					`${url.pathname}${url.search} ${response.headers()["x-vercel-test"] ?? ""}`,
				);
			}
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

		// The hover and the cold click reuse the files that idle loaded. Only the hole calls the function.
		expect(prefetched).toStrictEqual([]);
		expect(during).toStrictEqual([]);
		expect(answeredBy.toSorted()).toStrictEqual([
			"/_ebi/rsc?path=%2Fpricing&keys=pricing%40%2Fpricing function",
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
