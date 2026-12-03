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
});
