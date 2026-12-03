// Measures `vite dev` on a copy of the dev fixture: the time to start the server, the time to the first
// page with a cold and a warm dependency cache, and the time from a save to the update in the page.
// The time of a page opened later shows what a person sees after they click the URL.
// Run `pnpm run build` first.
//
//   node ./test/bench-dev.ts [--rounds 5] [--json <file>]
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { chromium } from "playwright";
import type { Page } from "playwright";
import { createServer } from "vite";

import { fixturesDirectory } from "./harness.ts";

const { values } = parseArgs({
	options: { rounds: { type: "string", default: "5" }, json: { type: "string" } },
});
const rounds = Number(values.rounds);
process.env.NODE_ENV = "development";

const root = join(fixturesDirectory, ".dev-bench");

function median(samples: number[]): number {
	const sorted = samples.toSorted((left, right) => left - right);
	return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

const browser = await chromium.launch(
	process.env.EBI_CHROME == null ? {} : { executablePath: process.env.EBI_CHROME },
);

type Start = { listenMs: number; firstPageMs: number; laterPageMs: number };

/** How long a person takes to open the URL that `vite dev` prints. */
const OPEN_DELAY_MS = 2000;

/**
 * Starts a dev server twice: once to load the home page at once, from the start of the server, and
 * once to load it `OPEN_DELAY_MS` after the server listens, from the click.
 */
async function start(): Promise<Start> {
	async function run(delayMs: number): Promise<{ listenMs: number; pageMs: number }> {
		const before = performance.now();
		const server = await createServer({ root, logLevel: "silent", server: { port: 0 } });
		await server.listen();
		const listenMs = performance.now() - before;
		const tab = await browser.newPage();
		await tab.waitForTimeout(delayMs);
		const opened = delayMs === 0 ? before : performance.now();
		await tab.goto(server.resolvedUrls?.local[0] ?? "", { waitUntil: "load" });
		await tab.waitForSelector("#page-counter");
		const pageMs = performance.now() - opened;
		await tab.close();
		await server.close();
		return { listenMs, pageMs };
	}
	const atOnce = await run(0);
	const later = await run(OPEN_DELAY_MS);
	return { listenMs: atOnce.listenMs, firstPageMs: atOnce.pageMs, laterPageMs: later.pageMs };
}

/** The time from a save to the DOM change, as the page sees it. */
async function update(
	page: Page,
	edit: { file: string; selector: string; from: string; to: string; shows: string; css?: boolean },
): Promise<number> {
	const path = join(root, edit.file);
	const watch = page.evaluate(
		async ({ selector, css, shows }) =>
			new Promise<number>((resolve) => {
				const check = (): void => {
					const element = document.querySelector(selector);
					let value = "";
					if (element != null) {
						value = css ? getComputedStyle(element).color : element.textContent;
					}
					if (value.includes(shows)) {
						resolve(performance.now());
					} else {
						requestAnimationFrame(check);
					}
				};
				check();
			}),
		{ selector: edit.selector, css: edit.css === true, shows: edit.shows },
	);
	const saved = await page.evaluate(() => performance.now());
	writeFileSync(path, readFileSync(path, "utf8").replace(edit.from, edit.to));
	return (await watch) - saved;
}

/** Each edit: the text to swap, and what the page shows after the swap (`shows`) and after the swap back (`showsBack`). */
const edits = [
	{
		name: "Server page",
		file: "app/home.tsx",
		selector: "#server-text",
		from: "home v1",
		to: "home v2",
		shows: "home v2",
		showsBack: "home v1",
	},
	{
		name: "Server layout",
		file: "app/root.tsx",
		selector: "#layout-text",
		from: "layout v1",
		to: "layout v2",
		shows: "layout v2",
		showsBack: "layout v1",
	},
	{
		name: "Client component",
		file: "app/counter.tsx",
		selector: "#page-counter",
		from: "count {",
		to: "clicks {",
		shows: "clicks",
		showsBack: "count",
	},
	{
		name: "CSS",
		file: "app/style.css",
		selector: "h1",
		from: "0, 0, 255",
		to: "255, 0, 0",
		shows: "rgb(255, 0, 0)",
		showsBack: "rgb(0, 0, 255)",
		css: true,
	},
];

rmSync(root, { recursive: true, force: true });
cpSync(join(fixturesDirectory, "dev"), root, { recursive: true });

rmSync(join(root, "node_modules"), { recursive: true, force: true });
const cold = await start();
const warm: Start[] = [];
for (let round = 0; round < rounds; round += 1) {
	warm.push(await start());
}

const server = await createServer({ root, logLevel: "silent", server: { port: 0 } });
await server.listen();
const page = await browser.newPage();
await page.goto(server.resolvedUrls?.local[0] ?? "", { waitUntil: "networkidle" });
const updates: Record<string, number[]> = {};
for (const edit of edits) {
	updates[edit.name] = [];
	for (let round = 0; round < rounds; round += 1) {
		// Why the swap back: each round edits the file again, so each save changes it.
		const forward = round % 2 === 0;
		// Why the pause: Vite's file watcher drops a change to a file within 50 ms of the last one.
		await page.waitForTimeout(100);
		const elapsed = await update(
			page,
			forward ? edit : { ...edit, from: edit.to, to: edit.from, shows: edit.showsBack },
		);
		updates[edit.name]?.push(elapsed);
	}
}
await browser.close();
await server.close();
rmSync(root, { recursive: true, force: true });

const result = {
	coldStart: cold,
	warmStart: {
		listenMs: median(warm.map((run) => run.listenMs)),
		firstPageMs: median(warm.map((run) => run.firstPageMs)),
		laterPageMs: median(warm.map((run) => run.laterPageMs)),
	},
	updateMs: Object.fromEntries(
		Object.entries(updates).map(([name, samples]) => [name, median(samples)]),
	),
};
function ms(value: number): string {
	return `${Math.round(value)} ms`;
}
const lines = [
	`Dev fixture, \`vite dev\`, median of ${rounds} rounds (cold start: 1 round)`,
	"",
	"| Measure | Time |",
	"| --- | ---: |",
	`| Cold start: server listens | ${ms(result.coldStart.listenMs)} |`,
	`| Cold start: page opened at once, from the start | ${ms(result.coldStart.firstPageMs)} |`,
	`| Warm start: server listens | ${ms(result.warmStart.listenMs)} |`,
	`| Warm start: page opened at once, from the start | ${ms(result.warmStart.firstPageMs)} |`,
	`| Warm start: page opened ${OPEN_DELAY_MS / 1000} s later, from the click | ${ms(result.warmStart.laterPageMs)} |`,
	...Object.entries(result.updateMs).map(([name, value]) => `| Update: ${name} | ${ms(value)} |`),
];
// oxlint-disable-next-line no-console -- the benchmark's output is its report.
console.log(lines.join("\n"));
if (values.json != null) {
	writeFileSync(values.json, JSON.stringify(result, null, 2));
}
