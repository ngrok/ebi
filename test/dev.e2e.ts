// End-to-end checks of `app-server start` in a real browser: each kind of edit updates the page in place, and
// client state and the TanStack Query cache survive it. The checks edit a copy of the `dev` fixture.
// Run `pnpm run build`, then `pnpm run test:fixtures`.
import {
	closeSync,
	cpSync,
	existsSync,
	openSync,
	readFileSync,
	rmSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { join } from "node:path";

import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { createServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixturesDirectory, startDev } from "./harness.ts";
import type { DevServer } from "./harness.ts";

const root = join(fixturesDirectory, ".dev-work");
let server: DevServer | undefined;
let browser: Browser;
let base = "";

beforeAll(async () => {
	rmSync(root, { recursive: true, force: true });
	cpSync(join(fixturesDirectory, "dev"), root, { recursive: true });
	server = await startDev(root);
	base = server.url;
	browser = await chromium.launch(
		process.env.EBI_CHROME == null ? {} : { executablePath: process.env.EBI_CHROME },
	);
});

afterAll(async () => {
	// Why the server first: it is a child process that outlives the tests, and `browser` is unset when
	// Chromium fails to launch.
	await server?.close();
	await browser.close();
	rmSync(root, { recursive: true, force: true });
});

/** Replaces text in a file of the fixture copy, as an editor save does. */
function edit(file: string, from: string, to: string): void {
	const path = join(root, file);
	const before = readFileSync(path, "utf8");
	if (!before.includes(from)) {
		throw new Error(`${file} does not contain ${from}`);
	}
	writeFileSync(path, before.replace(from, to));
}

/**
 * A page that has client state: each counter clicked once. It marks the window, so a check can tell
 * an update in place from a reload. It also lists the API requests that it makes.
 */
async function openPage(path: string): Promise<{ page: Page; api: string[] }> {
	const page = await browser.newPage();
	const api: string[] = [];
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.pathname.startsWith("/api/")) {
			api.push(url.pathname);
		}
	});
	await page.goto(base + path, { waitUntil: "networkidle" });
	for (const counter of await page.locator("button[id$=-counter]").all()) {
		await counter.click();
	}
	await page.evaluate(() => Reflect.set(globalThis, "ebiKept", true));
	return { page, api };
}

/** Whether the page is still the same document, with its client state. */
async function kept(page: Page): Promise<boolean> {
	return page.evaluate(() => Reflect.get(globalThis, "ebiKept") === true);
}

/** The text of Vite's error overlay, once it opens. */
async function overlay(page: Page): Promise<string> {
	const body = page.locator("vite-error-overlay .message-body");
	await body.waitFor();
	return (await body.textContent()) ?? "";
}

/**
 * Waits until the dev server answers `/app/board.tsx` as `ready` expects. Why the module and not a
 * page: a Vite restart keeps the HTTP server of `app-server start`, and only an answer tells that the
 * new config applies. A browser page would race the reload that Vite's client starts on a restart.
 */
async function boardModule(ready: (response: Response, body: string) => boolean): Promise<void> {
	await expect
		.poll(
			async () => {
				const response = await fetch(`${base}/app/board.tsx`);
				return ready(response, await response.text());
			},
			{ timeout: 20_000 },
		)
		.toBe(true);
}

async function text(page: Page, selector: string): Promise<string | null> {
	return page.locator(selector).textContent();
}

describe("app-server start", () => {
	it("a document's scripts carry the nonce of its CSP header, and the page runs", async () => {
		const response = await fetch(base);
		const nonce = /'nonce-(?<value>[^']+)'/u.exec(
			response.headers.get("content-security-policy") ?? "",
		)?.groups?.value;
		const scripts = [...(await response.text()).matchAll(/<script\b[^>]*>/gu)].map(([tag]) => tag);

		expect(nonce).toBeDefined();
		expect(scripts.length).toBeGreaterThan(0);
		expect(scripts.filter((tag) => !tag.includes(`nonce="${nonce ?? ""}"`))).toStrictEqual([]);

		const page = await browser.newPage();
		const blocked: string[] = [];
		page.on("console", (message) => {
			if (message.text().includes("Content Security Policy")) {
				blocked.push(message.text());
			}
		});
		await page.goto(base, { waitUntil: "networkidle" });
		await page.click("#page-counter");

		await expect(text(page, "#page-counter")).resolves.toBe("count 1");
		expect(blocked).toStrictEqual([]);

		await page.close();
	});

	it("plain `vite dev` stops with EBI_DEV_NEEDS_APP_SERVER at listen, and a server that never listens loads", async () => {
		// Why the server loads: Vitest makes one from the app's config to load modules, and never listens.
		const loaded = await createServer({
			root,
			logLevel: "silent",
			server: { port: 0, watch: null },
		});

		try {
			await expect(loaded.listen()).rejects.toThrow(
				/^EBI_DEV_NEEDS_APP_SERVER: [^]*`appServer\(\{ framework: ebiAdapter\(\) \}\)`[^]*`app-server start`/u,
			);
		} finally {
			await loaded.close();
		}
	});

	it("an edit to a server page renders in place and keeps client state", async () => {
		const { page } = await openPage("/");
		edit("app/home.tsx", "home v1", "home v2");
		await page.waitForSelector("#server-text:text('home v2')");

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#page-counter")).resolves.toBe("count 1");
		await expect(text(page, "#layout-counter")).resolves.toBe("count 1");

		await page.close();
	});

	it("an edit while a revalidation loads ends it, and its promise settles", async () => {
		const { page } = await openPage("/");
		const held = Promise.withResolvers<undefined>();
		const sent = Promise.withResolvers<undefined>();
		let first = true;
		await page.route(
			(url) => url.pathname === "/_ebi",
			async (route) => {
				if (!first) {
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
		await page.click("#reload");
		await sent.promise;
		await page.waitForSelector("#reload-state:text('loading waiting')");

		edit("app/home.tsx", "note v1", "note v2");
		await page.waitForSelector("#note:text('note v2')");
		held.resolve(undefined);

		await page.waitForSelector("#reload-state:text('idle settled')", { timeout: 5000 });

		await expect(kept(page)).resolves.toBe(true);

		await page.close();
	});

	it("a response from before an edit does not put the old output in the cache", async () => {
		const { page } = await openPage("/");
		// The first request for the slow page answers last: after the edit, and after a newer request.
		let release = (): void => {};
		const released = new Promise<void>((resolve) => {
			release = resolve;
		});
		let held: Promise<void> | undefined;
		await page.route(/\/slow\/_ebi\?/u, async (route) => {
			if (held != null) {
				await route.continue();
				return;
			}
			const response = await route.fetch();
			held = (async () => {
				await released;
				await route.fulfill({ response });
			})();
			await held;
		});
		await page.hover("a[href='/slow']");

		await expect.poll(() => held != null, { timeout: 10_000 }).toBe(true);

		const refreshed = page.waitForRequest((request) => new URL(request.url()).pathname === "/_ebi");
		edit("app/slow.tsx", "slow v1", "slow v2");
		await refreshed;
		await page.click("a[href='/slow']");
		await page.waitForSelector("#slow-text:text('slow v2')");
		const oldFinished = page.waitForEvent("requestfinished", (request) =>
			request.url().includes("/slow/_ebi?"),
		);
		release();
		await held;
		await oldFinished;
		// The page decodes the old payload in a later task.
		await page.evaluate(
			async () =>
				new Promise((resolve) => {
					setTimeout(resolve, 0);
				}),
		);
		// A second visit reads the cache.
		await page.click("a[href='/']");
		await page.waitForSelector("#server-text");
		await page.click("a[href='/slow']");

		await expect(text(page, "#slow-text")).resolves.toBe("slow v2");
		await expect(kept(page)).resolves.toBe(true);

		await page.close();
	});

	it("an edit to a server layout renders in place and keeps client state", async () => {
		const { page } = await openPage("/");
		edit("app/root.tsx", "layout v1", "layout v2");
		await page.waitForSelector("#layout-text:text('layout v2')");

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#page-counter")).resolves.toBe("count 1");

		await page.close();
	});

	it("an edit to a client component keeps its state", async () => {
		const { page } = await openPage("/");
		edit("app/counter.tsx", "count {count}", "clicks {count}");
		await page.waitForSelector("#page-counter:text('clicks 1')");

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#layout-counter")).resolves.toBe("clicks 1");

		await page.close();
	});

	it("an edit to CSS applies with no reload", async () => {
		const { page } = await openPage("/");
		edit("app/style.css", "0, 0, 255", "255, 0, 0");
		await page.waitForFunction(() => {
			const heading = document.querySelector("h1");
			return heading != null && getComputedStyle(heading).color === "rgb(255, 0, 0)";
		});

		await expect(kept(page)).resolves.toBe(true);

		await page.close();
	});

	it("an edit to a client route keeps its state and its query data", async () => {
		const { page, api } = await openPage("/board");
		await page.waitForSelector("#hits:text('hits')");
		edit("app/board.tsx", "board v1", "board v2");
		await page.waitForSelector("#client-text:text('board v2')");

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#board-counter")).resolves.toBe("count 1");
		expect(api).toStrictEqual(["/api/hits"]);

		await page.close();
	});

	it("an edit to a client layout keeps its state and the state of the page under it", async () => {
		const { page } = await openPage("/panel/board");
		edit("app/panel.tsx", "panel v1", "panel v2");
		await page.waitForSelector("#panel-text:text('panel v2')");

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#panel-counter")).resolves.toBe("panel 1");
		await expect(text(page, "#board-counter")).resolves.toBe("count 1");

		await page.close();
	});

	it("an edit to the routes file adds a route with no reload", async () => {
		const { page, api } = await openPage("/board");
		await page.waitForSelector("#hits:text('hits')");
		edit(
			"routes.ts",
			'route("board"',
			'route("added", "/added", { server: () => import("./app/home.tsx") }),\n\t\troute("board"',
		);
		await page.evaluate(() => {
			const link = document.createElement("a");
			link.href = "/added";
			link.id = "added";
			link.textContent = "Added";
			document.body.append(link);
		});

		// The server picks up the new table, then a client navigation reaches the route.
		await expect.poll(async () => (await fetch(`${base}/added`)).status).toBe(200);

		await page.click("#added");
		await page.waitForSelector("#server-text");

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#layout-counter")).resolves.toBe("clicks 1");
		expect(api).toStrictEqual(["/api/hits"]);

		await page.close();
	});

	it("an EbiError shows its code and fix, and the page reloads after the fix", async () => {
		const response = await fetch(`${base}/no-default`);

		expect(response.status).toBe(500);
		await expect(response.text()).resolves.toMatch(
			/EBI_NOT_A_COMPONENT[^]*Fix: [^]*ebi explain EBI_NOT_A_COMPONENT/u,
		);

		const page = await browser.newPage();
		await page.goto(`${base}/no-default`, { waitUntil: "networkidle" });

		await expect(overlay(page)).resolves.toMatch(
			/EBI_NOT_A_COMPONENT[^]*Fix: Export the page component/u,
		);

		edit("app/no-default.tsx", "export function Page", "export default function Page");
		await page.waitForSelector("#has-default");

		await page.close();
	});

	it("a bad route table shows its code and fix, and the page reloads after the fix", async () => {
		edit("routes.ts", 'route("slow", ', 'route("home", ');

		// The server picks up the new table.
		await expect.poll(async () => (await fetch(base)).status).toBe(500);

		const page = await browser.newPage();
		await page.goto(base, { waitUntil: "networkidle" });

		await expect(overlay(page)).resolves.toMatch(
			/EBI_ROUTE_DUPLICATE_ID[^]*Fix: Give each route a unique id/u,
		);

		edit("routes.ts", 'route("home", "/slow"', 'route("slow", "/slow"');
		await page.waitForSelector("#server-text");

		await page.close();
	});

	it("a dynamic layout whose component throws a Response shows EBI_DYNAMIC_RENDER_RESPONSE", async () => {
		const page = await browser.newPage();
		await page.goto(`${base}/refused`, { waitUntil: "networkidle" });

		await expect(overlay(page)).resolves.toMatch(
			/EBI_DYNAMIC_RENDER_RESPONSE[^]*route `refuser`[^]*Fix: Throw the `Response` in the layout's `loader`/u,
		);

		await page.close();
	});

	it("a loader error opens the overlay, and the fix renders in place", async () => {
		const { page } = await openPage("/broken");

		await expect(overlay(page)).resolves.toContain("the loader is broken");

		edit("app/broken.tsx", 'throw new Error("the loader is broken");', 'return "ok";');
		await page.waitForSelector("#fixed");

		await expect(kept(page)).resolves.toBe(true);
		await expect(page.locator("vite-error-overlay").count()).resolves.toBe(0);

		await page.close();
	});

	// Why a longer timeout: it restarts the server twice.
	it("with Query off, a TanStack Query import shows EBI_QUERY_OFF, and a route `prefetch` turns Query on", async () => {
		// With no `query` option, Query is on only when a route declares `prefetch`, and none does. Why
		// the options module now: the last step edits only it, so the check fails if it is not watched.
		writeFileSync(join(root, "board-options.ts"), "export const options = {};\n");
		edit(
			"routes.ts",
			'{ client: () => import("./app/board.tsx") }',
			'{ client: () => import("./app/board.tsx"), ...options }',
		);
		edit(
			"routes.ts",
			"export default [",
			'import { options } from "./board-options.ts";\n\nexport default [',
		);
		edit("vite.config.js", ", query: true", "");

		// Why the code and not any error: a request during the restart can fail with another error.
		// Why a 500 and not only a failure: under app-server, a module that fails must not fall
		// through to the page router's 404.
		await boardModule(
			(response, body) =>
				response.status === 500 && body.includes("Run `ebi explain EBI_QUERY_OFF` for more."),
		);
		const page = await browser.newPage();
		await page.goto(`${base}/board`, { waitUntil: "networkidle" });

		await expect(overlay(page)).resolves.toMatch(
			/EBI_QUERY_OFF[^]*board\.tsx[^]*Fix: Declare the page's queries with the route's `prefetch`/u,
		);

		// Why an edit to the options module only: the plugin must follow the routes file's imports, and
		// watch them.
		// Why a new page: a restart makes Vite's client reload the old page, and that reload races the
		// next `goto`.
		// Why a save in two steps: an editor can empty the file and then write it. The watcher sends
		// an event for the empty file and drops the event of the write that follows in 5 ms.
		await page.close();
		const file = openSync(join(root, "board-options.ts"), "w");
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
		writeSync(file, "export const options = { prefetch: () => undefined };\n");
		closeSync(file);
		await boardModule((response) => response.ok);
		const next = await browser.newPage();
		await next.goto(`${base}/board`, { waitUntil: "networkidle" });

		await expect.poll(async () => text(next, "#hits")).toMatch(/^hits \d+$/u);

		await next.close();
	}, 60_000);
});

describe("app-server start warm-up", () => {
	it("a module that fails while the server warms up loads again on the first request", async () => {
		const warmRoot = join(fixturesDirectory, ".dev-warm");
		rmSync(warmRoot, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "dev"), warmRoot, { recursive: true });
		// The routes module fails once on the server, as a module whose database is not up yet does.
		// Why a file: the server runs in another process, so it tells the test through the disk.
		const marker = join(warmRoot, "fail-once");
		writeFileSync(marker, "");
		const routesFile = join(warmRoot, "routes.ts");
		writeFileSync(
			routesFile,
			`${readFileSync(routesFile, "utf8")}
if (globalThis.process != null) {
	const fs = await import("node:fs");
	if (fs.existsSync(${JSON.stringify(marker)})) {
		fs.rmSync(${JSON.stringify(marker)});
		throw new Error("not ready yet");
	}
}
`,
		);
		const warm = await startDev(warmRoot);
		try {
			await expect.poll(() => existsSync(marker), { timeout: 10_000 }).toBe(false);

			const page = await browser.newPage();
			const response = await page.goto(warm.url, { waitUntil: "networkidle" });

			expect(response?.status()).toBe(200);
			await expect(text(page, "#server-text")).resolves.toBe("home v1");

			await page.close();
		} finally {
			await warm.close();
			rmSync(warmRoot, { recursive: true, force: true });
		}
	});
});

describe("app-server start with mantle", () => {
	const mantleRoot = join(fixturesDirectory, ".dev-mantle");
	let mantle: DevServer | undefined;
	let mantleBase = "";

	beforeAll(async () => {
		rmSync(mantleRoot, { recursive: true, force: true });
		// Why skip `node_modules`: a parallel build of the mantle fixture writes temporary files there.
		cpSync(join(fixturesDirectory, "mantle"), mantleRoot, {
			recursive: true,
			filter: (source) => !source.endsWith("/build") && !source.includes("node_modules"),
		});
		// A client island that imports mantle's DataTable, whose dependencies include a CommonJS module.
		writeFileSync(
			join(mantleRoot, "app/table-island.tsx"),
			`"use client";
import { DataTable } from "@ngrok/mantle/data-table";

export function TableIsland() {
	return <p id="table-island">{DataTable == null ? "missing" : "loaded"}</p>;
}
`,
		);
		// A client island with phosphor's icon context around one of mantle's icons. The icon reads the
		// context only if mantle and the app share one copy of phosphor's `IconBase`.
		writeFileSync(
			join(mantleRoot, "app/icon-island.tsx"),
			`"use client";
import { Alert } from "@ngrok/mantle/alert";
// Why the deep path: the package root is 3,000 files, and Vite bundles them before the first page.
import { IconContext } from "@phosphor-icons/react/dist/lib/context";

export function IconIsland() {
	return (
		<IconContext.Provider value={{ size: 20 }}>
			<Alert.Root intent="info" id="icon-island">
				<Alert.Icon />
			</Alert.Root>
		</IconContext.Provider>
	);
}
`,
		);
		const homeFile = join(mantleRoot, "app/home.tsx");
		writeFileSync(
			homeFile,
			readFileSync(homeFile, "utf8")
				.replace(
					'import { ThemeIsland } from "./theme-island.tsx";',
					'import { IconIsland } from "./icon-island.tsx";\nimport { TableIsland } from "./table-island.tsx";\nimport { ThemeIsland } from "./theme-island.tsx";',
				)
				.replace("<ThemeIsland />", "<ThemeIsland />\n\t\t\t<TableIsland />\n\t\t\t<IconIsland />")
				// Why no icon from the server: in development, React can send a server element in a
				// prop as a lazy reference, and mantle's Button rejects it. That is a separate issue.
				.replace('icon={<Globe id="icon" />}', ""),
		);
		// Why here and not in the fixture: the fixture's build checks serve it with the test server.
		const configFile = join(mantleRoot, "vite.config.js");
		writeFileSync(
			configFile,
			readFileSync(configFile, "utf8")
				.replace(
					'import { ebi } from "../../../dist/vite/index.js";',
					'import { appServer } from "@ngrok/app-server/vite";\n\nimport { ebiAdapter } from "../../../dist/app-server/vite.js";\nimport { ebi } from "../../../dist/vite/index.js";',
				)
				.replace(
					'ebi({ routes: "./routes.ts" }),',
					'ebi({ routes: "./routes.ts" }), appServer({ framework: ebiAdapter() }),',
				),
		);
		mantle = await startDev(mantleRoot);
		mantleBase = mantle.url;
	});

	afterAll(async () => {
		await mantle?.close();
		rmSync(mantleRoot, { recursive: true, force: true });
	});

	/** Replaces text in a file of the mantle copy, as an editor save does. */
	function editMantle(file: string, from: string, to: string): void {
		const path = join(mantleRoot, file);
		const before = readFileSync(path, "utf8");
		if (!before.includes(from)) {
			throw new Error(`${file} does not contain ${from}`);
		}
		writeFileSync(path, before.replace(from, to));
	}

	/**
	 * A page with the dark theme that a click chose, which is client state. It records each frame
	 * after the click where `<html>` does not have the dark theme, so a check can see a flash.
	 */
	async function openDarkPage(): Promise<Page> {
		const page = await browser.newPage();
		await page.goto(`${mantleBase}/`, { waitUntil: "networkidle" });
		await page.click("#theme-dark");
		await page.waitForFunction(() => document.documentElement.dataset.appliedTheme === "dark");
		await page.waitForSelector("#table-island:text('loaded')");
		// Why each frame: the browser paints only between frames, so a frame shows each theme a person sees.
		await page.evaluate(() => {
			const wrong: string[] = [];
			Reflect.set(globalThis, "themeChanges", wrong);
			Reflect.set(globalThis, "ebiKept", true);
			const html = document.documentElement;
			const sample = (): void => {
				if (html.dataset.appliedTheme !== "dark" || !html.classList.contains("dark")) {
					wrong.push(`${html.className} ${html.dataset.appliedTheme ?? ""}`);
				}
				requestAnimationFrame(sample);
			};
			requestAnimationFrame(sample);
		});
		return page;
	}

	/** The frames with the wrong theme, after the update and the work it starts have settled. */
	async function themeChanges(page: Page): Promise<string[]> {
		await page.waitForLoadState("networkidle");
		return page.evaluate(async () => {
			for (let frame = 0; frame < 3; frame++) {
				await new Promise((resolve) => {
					requestAnimationFrame(resolve);
				});
			}
			return Reflect.get(globalThis, "themeChanges") as string[];
		});
	}

	it("mantle's icons read the app's phosphor icon context", async () => {
		const page = await browser.newPage();
		await page.goto(`${mantleBase}/`, { waitUntil: "networkidle" });

		await expect(page.locator("#icon-island svg").getAttribute("width")).resolves.toBe("20");

		await page.close();
	});

	it("a CSS edit keeps the theme and client state, with no flash", async () => {
		const page = await openDarkPage();
		editMantle(
			"app/app.css",
			'@import "@ngrok/mantle/source-all.css";',
			'@import "@ngrok/mantle/source-all.css";\n#title { color: rgb(255, 0, 0); }',
		);
		await page.waitForFunction(
			() =>
				getComputedStyle(document.querySelector("#title") ?? document.body).color ===
				"rgb(255, 0, 0)",
		);

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#theme")).resolves.toBe("dark");
		await expect(themeChanges(page)).resolves.toStrictEqual([]);

		await page.close();
	});

	it("a server layout edit keeps the theme and client state, with no flash", async () => {
		const page = await openDarkPage();
		editMantle("app/root.tsx", '<a href="/account">Account</a>', '<a href="/account">Settings</a>');
		await page.waitForSelector("nav a:text('Settings')");

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#theme")).resolves.toBe("dark");
		await expect(themeChanges(page)).resolves.toStrictEqual([]);

		await page.close();
	});
});
