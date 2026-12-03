// End-to-end checks of `vite dev` in a real browser: each kind of edit updates the page in place, and
// client state and the TanStack Query cache survive it. The checks edit a copy of the `dev` fixture.
// Run `pnpm run build`, then `pnpm run test:fixtures`.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixturesDirectory } from "./harness.ts";

// Why: the fixture config sets `production` for the builds. A dev server runs React's development build.
process.env.NODE_ENV = "development";

const root = join(fixturesDirectory, ".dev-work");
let server: ViteDevServer;
let browser: Browser;
let base = "";

beforeAll(async () => {
	rmSync(root, { recursive: true, force: true });
	cpSync(join(fixturesDirectory, "dev"), root, { recursive: true });
	server = await createServer({ root, server: { port: 0, host: "127.0.0.1" } });
	await server.listen();
	base = server.resolvedUrls?.local[0]?.replace(/\/$/u, "") ?? "";
	browser = await chromium.launch(
		process.env.EBI_CHROME == null ? {} : { executablePath: process.env.EBI_CHROME },
	);
});

afterAll(async () => {
	await browser.close();
	await server.close();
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
 * Waits until the server restarts and answers. Why the HTTP server and not the URL: a restart makes
 * a new one, and it can listen on the same port again or on another one.
 */
async function restarted(): Promise<void> {
	const before = server.httpServer;

	await expect
		.poll(
			async () => {
				base = server.resolvedUrls?.local[0]?.replace(/\/$/u, "") ?? "";
				return (
					server.httpServer !== before &&
					(await fetch(base).then(
						(response) => response.ok,
						() => false,
					))
				);
			},
			{ timeout: 20_000 },
		)
		.toBe(true);
}

async function text(page: Page, selector: string): Promise<string | null> {
	return page.locator(selector).textContent();
}

describe("vite dev", () => {
	it("an edit to a server page renders in place and keeps client state", async () => {
		const { page } = await openPage("/");
		edit("app/home.tsx", "home v1", "home v2");
		await page.waitForSelector("#server-text:text('home v2')");

		await expect(kept(page)).resolves.toBe(true);
		await expect(text(page, "#page-counter")).resolves.toBe("count 1");
		await expect(text(page, "#layout-counter")).resolves.toBe("count 1");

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
		await page.route(/path=%2Fslow/u, async (route) => {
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

		const refreshed = page.waitForRequest((request) => request.url().includes("path=%2F&"));
		edit("app/slow.tsx", "slow v1", "slow v2");
		await refreshed;
		await page.click("a[href='/slow']");
		await page.waitForSelector("#slow-text:text('slow v2')");
		const oldFinished = page.waitForEvent("requestfinished", (request) =>
			request.url().includes("path=%2Fslow"),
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
		await restarted();

		const page = await browser.newPage();
		await page.goto(`${base}/board`, { waitUntil: "networkidle" });

		await expect(overlay(page)).resolves.toMatch(
			/EBI_QUERY_OFF[^]*board\.tsx[^]*Fix: Declare the page's queries with the route's `prefetch`/u,
		);

		// Why an edit to the options module only: the plugin must follow the routes file's imports, and
		// watch them.
		edit("board-options.ts", "{}", "{ prefetch: () => undefined }");
		await restarted();
		await page.goto(`${base}/board`, { waitUntil: "networkidle" });

		await expect.poll(async () => text(page, "#hits")).toMatch(/^hits \d+$/u);

		await page.close();
	}, 60_000);
});

describe("vite dev warm-up", () => {
	it("a module that fails while the server warms up loads again on the first request", async () => {
		const warmRoot = join(fixturesDirectory, ".dev-warm");
		rmSync(warmRoot, { recursive: true, force: true });
		cpSync(join(fixturesDirectory, "dev"), warmRoot, { recursive: true });
		// The routes module fails once on the server, as a module whose database is not up yet does.
		const routesFile = join(warmRoot, "routes.ts");
		writeFileSync(
			routesFile,
			`${readFileSync(routesFile, "utf8")}
if (globalThis.process?.env.EBI_FAIL_ONCE === "1") {
	delete process.env.EBI_FAIL_ONCE;
	throw new Error("not ready yet");
}
`,
		);
		process.env.EBI_FAIL_ONCE = "1";
		const warm = await createServer({ root: warmRoot, server: { port: 0, host: "127.0.0.1" } });
		try {
			await warm.listen();

			await expect.poll(() => process.env.EBI_FAIL_ONCE, { timeout: 10_000 }).toBeUndefined();

			const page = await browser.newPage();
			const response = await page.goto(warm.resolvedUrls?.local[0] ?? "", {
				waitUntil: "networkidle",
			});

			expect(response?.status()).toBe(200);
			await expect(text(page, "#server-text")).resolves.toBe("home v1");

			await page.close();
		} finally {
			delete process.env.EBI_FAIL_ONCE;
			await warm.close();
			rmSync(warmRoot, { recursive: true, force: true });
		}
	});
});

describe("vite dev with mantle", () => {
	const mantleRoot = join(fixturesDirectory, ".dev-mantle");
	let mantle: ViteDevServer | undefined;
	let mantleBase = "";

	beforeAll(async () => {
		rmSync(mantleRoot, { recursive: true, force: true });
		// Why skip `node_modules`: a parallel build of the mantle fixture writes temporary files there.
		cpSync(join(fixturesDirectory, "mantle"), mantleRoot, {
			recursive: true,
			filter: (source) => !source.endsWith("/build") && !source.includes("node_modules"),
		});
		// The app's own dependencies, which the `ebi` plugin scans for client packages. Without this
		// file, the scan reads ebi's root `package.json`.
		writeFileSync(
			join(mantleRoot, "package.json"),
			JSON.stringify({
				name: "ebi-dev-mantle",
				private: true,
				type: "module",
				dependencies: {
					"@ngrok/mantle": "*",
					"@phosphor-icons/react": "*",
					react: "*",
					"react-dom": "*",
				},
			}),
		);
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
import { IconContext } from "@phosphor-icons/react";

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
		mantle = await createServer({ root: mantleRoot, server: { port: 0, host: "127.0.0.1" } });
		await mantle.listen();
		mantleBase = mantle.resolvedUrls?.local[0]?.replace(/\/$/u, "") ?? "";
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
