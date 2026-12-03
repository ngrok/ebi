// End-to-end checks of the `create-ebi` templates: each one scaffolds, builds against this repo's
// built package, serves on app-server, and works in a real browser. Run `pnpm run build` first.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";

import { chromium } from "playwright";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildFixture, fixturesDirectory, serveFixture } from "./harness.ts";
import type { Served } from "./harness.ts";

const work = join(fixturesDirectory, ".create");
const repo = join(fixturesDirectory, "..", "..");
const servers: Record<string, Served> = {};
let browser: Browser;

/** Scaffolds a template, and links `@ngrok/ebi` to this repo as an install does. */
function scaffold(template: "site" | "app"): void {
	const target = join(work, template);
	execFileSync(
		process.execPath,
		[join(repo, "packages/create-ebi/index.js"), target, "--template", template],
		{
			stdio: "ignore",
		},
	);
	mkdirSync(join(target, "node_modules/@ngrok"), { recursive: true });
	symlinkSync(
		relative(join(target, "node_modules/@ngrok"), repo),
		join(target, "node_modules/@ngrok/ebi"),
	);
}

beforeAll(async () => {
	rmSync(work, { recursive: true, force: true });
	for (const template of ["site", "app"] as const) {
		scaffold(template);
		// Why one at a time: the build prerenders in this process.
		await buildFixture(`.create/${template}`);
		execFileSync(join(repo, "node_modules/.bin/tsc"), ["-p", join(work, template)], {
			stdio: "inherit",
		});
		servers[template] = await serveFixture(`.create/${template}`);
	}
	browser = await chromium.launch(
		process.env.EBI_CHROME == null ? {} : { executablePath: process.env.EBI_CHROME },
	);
});

afterAll(async () => {
	await browser.close();
	for (const server of Object.values(servers)) {
		server.close();
	}
	rmSync(work, { recursive: true, force: true });
});

function base(template: string): string {
	return servers[template]?.url ?? "";
}

describe("site template", () => {
	it("serves each page, with the theme of the cookie", async () => {
		const statuses = await Promise.all(
			["/", "/about", "/contact"].map(async (path) => (await fetch(base("site") + path)).status),
		);

		expect(statuses).toStrictEqual([200, 200, 200]);

		const dark = await fetch(`${base("site")}/contact`, {
			headers: { cookie: "mantle-ui-theme=dark" },
		});

		await expect(dark.text()).resolves.toContain('data-applied-theme="dark"');
	});

	it("validates the contact form with no JavaScript", async () => {
		const post = async (email: string): Promise<string> =>
			(
				await fetch(`${base("site")}/contact`, {
					method: "POST",
					headers: { origin: base("site") },
					body: new URLSearchParams({ email }),
				})
			).text();

		await expect(post("nope")).resolves.toContain("Enter an email address.");
		await expect(post("a@example.com")).resolves.toContain("We will write to");
	});
});

describe("app template", () => {
	it("renders the projects and a project with no error", async () => {
		const page = await browser.newPage();
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`${base("app")}/`, { waitUntil: "networkidle" });
		await page.getByRole("link", { name: "Public API" }).click();
		await page.getByRole("heading", { name: "Public API" }).waitFor();

		expect(new URL(page.url()).pathname).toBe("/projects/api");
		expect(errors).toStrictEqual([]);

		await page.close();
	});

	it("sends each query once, not in a loop", async () => {
		const page = await browser.newPage();
		const api: string[] = [];
		page.on("request", (request) => {
			if (new URL(request.url()).pathname.startsWith("/api/")) {
				api.push(request.url());
			}
		});
		await page.goto(`${base("app")}/projects/web`, { waitUntil: "networkidle" });
		await page.waitForTimeout(500);

		expect(api.length).toBeLessThanOrEqual(1);

		await page.close();
	});

	it("saves the settings form with no JavaScript", async () => {
		const response = await fetch(`${base("app")}/settings`, {
			method: "POST",
			headers: { origin: base("app") },
			body: new URLSearchParams({ name: "Core" }),
		});

		await expect(response.text()).resolves.toMatch(/Saved (?:<!-- -->)?Core/u);
	});
});
