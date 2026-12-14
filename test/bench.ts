// Measures the app fixture against its React Router 8 twin in a real browser: the Core Web Vitals of
// a document load, JavaScript per page, navigation latency cold and after a hover prefetch, and the
// requests that each navigation makes. Each page sends a Chrome user agent, and a row loads the page
// with a Googlebot user agent. `test/bench-cpu.ts` measures each server's CPU. Run `pnpm run build`
// first.
//
//   node ./test/bench.ts [--rounds 5] [--slow] [--json <file>] [--check] [--base <ref>]
//
// `--slow` emulates a mobile device as Lighthouse does: a 412 × 823 viewport, 150 ms round trip,
// 1.6 Mbps down, and a 4x slower CPU. `--check` exits with 1 when ebi misses a budget in
// `test/bench-budgets.ts`. With `--base`, the git ref of the merge base, it also fails when this
// branch changes a `jsGzipBytes` line to a number that is not ebi's measured bytes.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

import { chromium } from "playwright";
import type { Browser, Page } from "playwright";

import {
	botBudgets,
	botFirstByteBudgetMs,
	budgets,
	chainBudgetMs,
	prefetchedVsStartMs,
	noShellFirstByteBudgetMs,
} from "./bench-budgets.ts";
import type { Metric } from "./bench-budgets.ts";
import { buildFixture, serveFixture, startCommand } from "./harness.ts";
import { installVitals, readVitals } from "./vitals.ts";
import type { Vitals } from "./vitals.ts";

const { values } = parseArgs({
	options: {
		rounds: { type: "string", default: "5" },
		slow: { type: "boolean", default: false },
		json: { type: "string" },
		check: { type: "boolean", default: false },
		base: { type: "string" },
	},
});
/**
 * The measured bytes that each `jsGzipBytes` line of a `test/bench-budgets.ts` names, desktop first.
 * Why from the text: the merge base's file is only text here, and each line has this form.
 */
function jsLines(text: string): number[] {
	const lines = [...text.matchAll(/jsGzipBytes: (?<bytes>\d[\d_]*) \+ JS_ALLOWANCE_BYTES/gu)].map(
		(match) => Number(match.groups?.bytes?.replaceAll("_", "")),
	);
	// Why: a line in another form would turn the check off with no sign.
	if (lines.length !== 2) {
		throw new Error(
			"test/bench-budgets.ts must have two lines `jsGzipBytes: <bytes> + JS_ALLOWANCE_BYTES`.",
		);
	}
	return lines;
}
/**
 * Why: a branch that changes the line must name its own measured bytes. A number under them hides
 * bytes in the allowance, and a number over them gives later changes room that no one measured.
 * The allowance still covers a branch that does not change the line. Why before the run: a bad
 * ref then fails at once, not after the measurements.
 */
const headLines = jsLines(readFileSync(new URL("bench-budgets.ts", import.meta.url), "utf8"));
const baseLines =
	values.base == null
		? undefined
		: jsLines(
				execFileSync("git", ["show", `${values.base}:test/bench-budgets.ts`], { encoding: "utf8" }),
			);
const rounds = Number(values.rounds);
const profile = values.slow ? "mobile" : "desktop";

type Variant = { name: string; fixture: string };
const variants: Variant[] = [
	{ name: "ebi", fixture: "app" },
	{ name: "react-router 8", fixture: "app-rr8" },
	{ name: "tanstack start", fixture: "app-start" },
	{ name: "next.js 16", fixture: "app-next" },
	// The same three apps behind `@ngrok/app-server`, as production serves them. Why next to the rows
	// above, not in place of them: those rows keep their budgets and their history. These rows have
	// no budget yet.
	{ name: "ebi on app-server", fixture: "app-app-server" },
	{ name: "react-router 8 on app-server", fixture: "app-rr8-app-server" },
	{ name: "tanstack start on app-server", fixture: "app-start-app-server" },
];

type Sample = Vitals & {
	variant: string;
	jsGzipBytes: number;
	coldMs: number;
	coldRequests: number;
	prefetchedMs: number;
	prefetchedRequests: number;
	/** ebi only: a cold click into a client route whose module imports a chain of three chunks. */
	chainColdMs: number;
	/** ebi only: a prefetched click while an island in the page's layout waits to hydrate. */
	hydratingMs: number;
	/**
	 * The same document load with a Googlebot user agent. `doneMs` is the time to the document's last
	 * byte, which the server's wait sets and the browser's frames do not.
	 */
	bot: Pick<Vitals, "ttfbMs" | "fcpMs" | "lcpMs"> & { doneMs: number };
};

/** How long the island of the hydrating row waits to hydrate after the click. */
const HYDRATE_MS = 1000;

/**
 * The user agent of each page: Chrome of the browser's major version, for the profile's device, as
 * Chrome reduces it. Why not Playwright's default: it says `HeadlessChrome`, which `isbot` counts as
 * a bot. A server can then send the bot path, such as a render that waits for each loader before the
 * first byte, not the page that people get.
 */
function chromeUserAgent(browser: Browser): string {
	const major = browser.version().split(".")[0] ?? "";
	return values.slow
		? `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`
		: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/** Googlebot's user agent for the profile's device, for the row that crawlers get. */
function googlebotUserAgent(browser: Browser): string {
	const version = browser.version();
	return values.slow
		? `Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)`
		: `Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/${version} Safari/537.36`;
}

async function openPage(
	browser: Browser,
	url: string,
	{
		before,
		userAgent = chromeUserAgent(browser),
	}: { before?: (page: Page) => Promise<void>; userAgent?: string } = {},
): Promise<{ page: Page; requests: string[]; scripts: Buffer[] }> {
	const context = await browser.newContext({
		userAgent,
		...(values.slow
			? { viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75 }
			: { viewport: { width: 1350, height: 900 } }),
	});
	const page = await context.newPage();
	await installVitals(page);
	const cdp = await context.newCDPSession(page);
	// Why: the client hints (`Sec-CH-UA`, `Sec-CH-UA-Mobile`) still say `HeadlessChrome` and desktop
	// with only the context's user agent. This sets them for the profile, with no change to the viewport.
	const major = browser.version().split(".")[0] ?? "";
	await cdp.send("Emulation.setUserAgentOverride", {
		userAgent,
		userAgentMetadata: {
			brands: [
				{ brand: "Chromium", version: major },
				{ brand: "Google Chrome", version: major },
			],
			fullVersion: browser.version(),
			platform: values.slow ? "Android" : "Linux",
			platformVersion: values.slow ? "10.0.0" : "",
			architecture: values.slow ? "" : "x86",
			model: values.slow ? "K" : "",
			mobile: values.slow,
		},
	});
	if (values.slow) {
		await cdp.send("Network.emulateNetworkConditions", {
			offline: false,
			latency: 150,
			downloadThroughput: (1.6 * 1024 * 1024) / 8,
			uploadThroughput: (750 * 1024) / 8,
		});
		await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
	}
	const origin = new URL(url).origin;
	const requests: string[] = [];
	const scripts: Buffer[] = [];
	page.on("request", (request) => {
		const target = new URL(request.url());
		if (target.origin === origin) {
			requests.push(target.pathname + target.search);
		}
	});
	page.on("response", (response) => {
		if (response.request().resourceType() === "script") {
			response.body().then(
				(body) => scripts.push(body),
				() => null,
			);
		}
	});
	await before?.(page);
	const response = await page.goto(url, { waitUntil: "networkidle" });
	// Why: an error page also has vitals, and a row must not count it.
	if (response?.status() !== 200) {
		throw new Error(`${url} answered ${String(response?.status())} to ${userAgent}`);
	}
	return { page, requests, scripts };
}

/**
 * Clicks a link with a real mouse and resolves with the time from the click event until the target's
 * heading is in the DOM, as the page's clock measures it.
 */
async function timeClick(page: Page, href: string, selector: string): Promise<number> {
	await page.evaluate((wanted) => {
		const done = new Promise<number>((resolve) => {
			document.addEventListener(
				"click",
				(event) => {
					const observer = new MutationObserver(() => {
						if (document.querySelector(wanted) != null) {
							observer.disconnect();
							resolve(performance.now() - event.timeStamp);
						}
					});
					observer.observe(document.body, { childList: true, subtree: true, characterData: true });
				},
				{ capture: true, once: true },
			);
		});
		Reflect.set(globalThis, "__ebiClick", done);
	}, selector);
	await page.click(`a[href="${href}"]`);
	return page.evaluate(async () => Reflect.get(globalThis, "__ebiClick") as Promise<number>);
}

async function measure(
	browser: Browser,
	variant: Variant,
	{ url, heldUrl }: { url: string; heldUrl: string },
): Promise<Sample> {
	const target = "/endpoints/ep_0003";
	const done = "#endpoint";
	// Cold: a document load, then a click with no hover, so nothing was prefetched.
	const cold = await openPage(browser, `${url}/endpoints`);
	const jsGzipBytes = cold.scripts.reduce((sum, body) => sum + gzipSync(body).length, 0);
	const load = await readVitals(cold.page);
	let start = cold.requests.length;
	const coldMs = await timeClick(cold.page, target, done);
	await cold.page.waitForLoadState("networkidle");
	const coldRequests = cold.requests.length - start;
	// The click was the page's first interaction, so its INP is that click's.
	const { inpMs } = await readVitals(cold.page);
	await cold.page.context().close();
	// Prefetched: hover first, as a person does, and wait for the prefetch to settle.
	const warm = await openPage(browser, `${url}/endpoints`);
	await warm.page.hover(`a[href="${target}"]`);
	await warm.page.waitForTimeout(values.slow ? 1500 : 300);
	await warm.page.waitForLoadState("networkidle");
	start = warm.requests.length;
	const prefetchedMs = await timeClick(warm.page, target, done);
	await warm.page.waitForLoadState("networkidle");
	const prefetchedRequests = warm.requests.length - start;
	await warm.page.context().close();
	// Why: a server may give a crawler its bot path, which can wait for each loader before the first byte.
	const crawled = await openPage(browser, `${url}/endpoints`, {
		userAgent: googlebotUserAgent(browser),
	});
	const { ttfbMs, fcpMs, lcpMs } = await readVitals(crawled.page);
	const doneMs = await crawled.page.evaluate(
		() =>
			(performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)
				?.responseEnd ?? 0,
	);
	await crawled.page.context().close();
	// Why ebi only: the other variants have no `/deep` route. Why a chain: a dashboard route imports
	// shared chunks that import more chunks, and a cold click must load them all at once.
	let chainColdMs = Number.NaN;
	if (variant.fixture === "app") {
		const chain = await openPage(browser, `${url}/endpoints`);
		await chain.page.evaluate(() => {
			document.body.insertAdjacentHTML("beforeend", '<a href="/deep">Deep</a>');
		});
		chainColdMs = await timeClick(chain.page, "/deep", "#deep");
		await chain.page.context().close();
	}
	// Why: React holds a navigation until a dehydrated boundary in its path hydrates, except where a
	// bug in its bailout commits around the boundary (#76). The held fixture's island reads the
	// location, and a gate makes it wait HYDRATE_MS after the click. A time near HYDRATE_MS shows the
	// hold. A run where the island was not held is not counted.
	let hydratingMs = Number.NaN;
	if (variant.fixture === "app") {
		const held = await openPage(browser, `${heldUrl}/held/one`, {
			before: async (page) => {
				await page.addInitScript(() => {
					const release: Record<string, () => void> = {};
					const gates = {
						url: new Promise<void>((resolve) => {
							release.url = resolve;
						}),
					};
					Object.assign(globalThis, { ebiGates: gates, ebiRelease: release });
				});
			},
		});
		// Why the response: the click must take a prefetch that is done, as in the prefetched row.
		const prefetched = held.page.waitForResponse(
			async (response) =>
				new URL(response.url()).pathname.endsWith("/_ebi") && (await response.finished()) == null,
		);
		await held.page.hover('a[href="/held/two"]');
		await prefetched;
		// Why in the click: the island must wait HYDRATE_MS after the click, not after this call.
		// Why the node: a run counts only while the island's own server element waits.
		const heldBefore = await held.page.evaluate((ms) => {
			const island = document.querySelector("#url-note:not([data-hydrated])");
			Reflect.set(globalThis, "ebiIsland", island);
			document.addEventListener(
				"click",
				() => {
					setTimeout(() => {
						Reflect.set(
							globalThis,
							"ebiHeldAtRelease",
							island instanceof HTMLElement &&
								island.isConnected &&
								island.dataset.hydrated == null,
						);
						(Reflect.get(Reflect.get(globalThis, "ebiRelease") as object, "url") as () => void)();
					}, ms);
				},
				{ capture: true, once: true },
			);
			return island != null;
		}, HYDRATE_MS);
		const ms = await timeClick(held.page, "/held/two", '#held-page[data-page="two"]');
		// The row counts only when the island waited until the page showed, or the page waited for it.
		const { heldAtCommit, heldAtRelease } = await held.page.evaluate(() => {
			const island = Reflect.get(globalThis, "ebiIsland") as Element | null;
			return {
				heldAtCommit:
					island instanceof HTMLElement && island.isConnected && island.dataset.hydrated == null,
				heldAtRelease: Reflect.get(globalThis, "ebiHeldAtRelease") === true,
			};
		});
		if (heldBefore && (heldAtCommit || (ms >= HYDRATE_MS && heldAtRelease))) {
			hydratingMs = ms;
		}
		await held.page.context().close();
	}
	return {
		...load,
		inpMs,
		variant: variant.name,
		jsGzipBytes,
		coldMs,
		coldRequests,
		prefetchedMs,
		prefetchedRequests,
		chainColdMs,
		hydratingMs,
		bot: { ttfbMs, fcpMs, lcpMs, doneMs },
	};
}

function median(numbers: number[]): number {
	const sorted = numbers.toSorted((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

for (const variant of variants) {
	// oxlint-disable-next-line no-await-in-loop -- the builds prerender in this process, one at a time.
	await buildFixture(variant.fixture);
}
await buildFixture("held");
const served = await Promise.all(variants.map(async (variant) => serveFixture(variant.fixture)));
const heldServer = await serveFixture("held");
const servers = variants.map((variant, index) => ({
	variant: variant.name,
	command: startCommand(served[index]?.pid ?? 0),
}));
await buildFixture("site");

/** The time to the first byte of `url` for `userAgent`, from this process, with no throttle. */
async function firstByteMs(url: string, userAgent: string): Promise<number> {
	const started = performance.now();
	const response = await fetch(url, { headers: { "user-agent": userAgent } });
	if (response.status !== 200) {
		throw new Error(`${url} answered ${String(response.status)} to ${userAgent}`);
	}
	const reader = response.body?.getReader();
	await reader?.read();
	const elapsed = performance.now() - started;
	await reader?.cancel();
	return elapsed;
}

/**
 * The time to the first byte of a document with no PPR shell, whose one boundary takes 1 s: the
 * site fixture's `/pricing` with `?__noppr`, from a browser. The shell must not wait for the boundary.
 */
async function noShellFirstByteMs(url: string): Promise<number> {
	const started = performance.now();
	const response = await fetch(`${url}/pricing?__noppr`, {
		headers: {
			"user-agent":
				"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
			"x-hole-delay": "1000",
		},
	});
	const reader = response.body?.getReader();
	await reader?.read();
	const elapsed = performance.now() - started;
	await reader?.cancel();
	return elapsed;
}
const site = await serveFixture("site");
const noShellSamples: number[] = [];
try {
	for (let round = 0; round < rounds; round += 1) {
		// oxlint-disable-next-line no-await-in-loop -- one request at a time, so each time is its own.
		noShellSamples.push(await noShellFirstByteMs(site.url));
	}
} finally {
	site.close();
}
const browser = await chromium.launch(
	process.env.EBI_CHROME == null ? {} : { executablePath: process.env.EBI_CHROME },
);
const samples: Sample[] = [];
const botFirstByteSamples: number[] = [];
try {
	for (let round = 0; round < rounds; round += 1) {
		for (const [index, variant] of variants.entries()) {
			// oxlint-disable-next-line no-await-in-loop -- one page at a time, so the variants share no CPU.
			samples.push(
				await measure(browser, variant, { url: served[index]?.url ?? "", heldUrl: heldServer.url }),
			);
		}
	}
	// Why from Node, not the browser: the mobile profile's 150 ms latency hides a server wait of up to
	// about that long, such as a loader that only the mobile Googlebot waits for.
	const botUserAgent = googlebotUserAgent(browser);
	for (let round = 0; round < rounds; round += 1) {
		// oxlint-disable-next-line no-await-in-loop -- one request at a time, so each time is its own.
		botFirstByteSamples.push(await firstByteMs(`${served[0]?.url ?? ""}/endpoints`, botUserAgent));
	}
} finally {
	await browser.close();
	for (const server of served) {
		server.close();
	}
	heldServer.close();
}

type Row = Record<Metric, number> & { variant: string };
const rows: Row[] = variants.map((variant) => {
	const own = samples.filter((sample) => sample.variant === variant.name);
	const pick = (key: Exclude<keyof Sample, "variant" | "bot">): number =>
		median(own.map((sample) => sample[key]));
	return {
		variant: variant.name,
		jsGzipBytes: pick("jsGzipBytes"),
		ttfbMs: Math.round(pick("ttfbMs")),
		fcpMs: Math.round(pick("fcpMs")),
		lcpMs: Math.round(pick("lcpMs")),
		cls: Math.round(pick("cls") * 1000) / 1000,
		tbtMs: Math.round(pick("tbtMs")),
		inpMs: Math.round(pick("inpMs")),
		coldMs: Math.round(pick("coldMs")),
		coldRequests: pick("coldRequests"),
		prefetchedMs: Math.round(pick("prefetchedMs")),
		prefetchedRequests: pick("prefetchedRequests"),
	};
});

const botRows = variants.map((variant) => {
	const own = samples.filter((sample) => sample.variant === variant.name);
	// Why NaN: `readVitals` gives 0 for a metric that the page never reported, such as a blank page
	// with no LCP. A NaN fails the check, and a 0 would pass it.
	const pick = (key: keyof Sample["bot"]): number => {
		const measured = own.map((sample) => sample.bot[key]);
		return measured.every((value) => value > 0) ? Math.round(median(measured)) : Number.NaN;
	};
	return {
		variant: variant.name,
		ttfbMs: pick("ttfbMs"),
		fcpMs: pick("fcpMs"),
		lcpMs: pick("lcpMs"),
		doneMs: pick("doneMs"),
	};
});

const botBudget = botBudgets[profile];
const ebiBot = botRows[0];
const botMisses = (["ttfbMs", "lcpMs"] as const).filter(
	(metric) => ebiBot != null && !(ebiBot[metric] <= botBudget[metric]),
);

const columns: { metric: Metric; label: string; unit: string }[] = [
	{ metric: "ttfbMs", label: "TTFB", unit: " ms" },
	{ metric: "fcpMs", label: "FCP", unit: " ms" },
	{ metric: "lcpMs", label: "LCP", unit: " ms" },
	{ metric: "cls", label: "CLS", unit: "" },
	{ metric: "tbtMs", label: "TBT", unit: " ms" },
	{ metric: "inpMs", label: "INP", unit: " ms" },
	{ metric: "jsGzipBytes", label: "JS (gzip)", unit: " B" },
	{ metric: "coldMs", label: "Cold nav", unit: " ms" },
	{ metric: "coldRequests", label: "Requests", unit: "" },
	{ metric: "prefetchedMs", label: "Prefetched nav", unit: " ms" },
	{ metric: "prefetchedRequests", label: "Requests", unit: "" },
];
const budget = budgets[profile];
const ebiRow = rows[0];
const misses = columns.filter(({ metric }) => ebiRow != null && ebiRow[metric] > budget[metric]);
const jsLine = headLines[profile === "desktop" ? 0 : 1];
const jsLineChanged = baseLines != null && baseLines.join(",") !== headLines.join(",");
const jsLineMiss = jsLineChanged && jsLine !== ebiRow?.jsGzipBytes;
const chainMs = Math.round(
	median(samples.filter((sample) => sample.variant === "ebi").map((sample) => sample.chainColdMs)),
);
const chainMiss = chainMs > chainBudgetMs[profile];
// Why mobile only: see `prefetchedVsStartMs`. `NaN` fails the check when a row is missing.
const startRow = rows.find((row) => row.variant === "tanstack start");
const prefetchedOverStart =
	(ebiRow?.prefetchedMs ?? Number.NaN) - (startRow?.prefetchedMs ?? Number.NaN);
const prefetchedOverStartMiss = values.slow && !(prefetchedOverStart <= prefetchedVsStartMs);
const hydratingMs = Math.round(
	median(
		samples
			.filter((sample) => sample.variant === "ebi" && !Number.isNaN(sample.hydratingMs))
			.map((sample) => sample.hydratingMs),
	),
);
const hydratingRuns = samples.filter(
	(sample) => sample.variant === "ebi" && !Number.isNaN(sample.hydratingMs),
).length;
const botFirstByte = Math.round(median(botFirstByteSamples));
const botFirstByteMiss = !(botFirstByte <= botFirstByteBudgetMs);
const noShellMs = Math.round(median(noShellSamples));
const noShellMiss = noShellMs > noShellFirstByteBudgetMs;
function tableRow(cells: string[]): string {
	return `| ${cells.join(" | ")} |`;
}
process.stdout.write(
	[
		`### App fixture, ${values.slow ? "mobile (slow)" : "desktop"}, median of ${rounds} rounds`,
		"",
		"Document load of `/endpoints` (Core Web Vitals), then a click to `/endpoints/ep_0003`.",
		"",
		tableRow(["Variant", ...columns.map((column) => column.label)]),
		tableRow(["---", ...columns.map(() => "---:")]),
		...rows.map((row) =>
			tableRow([row.variant, ...columns.map(({ metric, unit }) => `${row[metric]}${unit}`)]),
		),
		tableRow([
			"ebi budget",
			...columns.map(({ metric, unit }) => {
				const mark = misses.some((miss) => miss.metric === metric) ? " ❌" : "";
				return `${budget[metric]}${unit}${mark}`;
			}),
		]),
		"",
		misses.length === 0
			? "ebi is within each budget."
			: `ebi misses its budget for ${misses.map((miss) => miss.label).join(", ")}.`,
		"",
		"The rows on app-server run each framework behind `@ngrok/app-server`, as production does. app-server compresses each answer with brotli and adds security headers (such as `x-content-type-options` and `referrer-policy`), `server-timing`, and a request id, and writes a log line for each request. Their times differ from the rows above by that work, not by a change in the framework. They have no budget yet.",
		"",
		`Servers on Node ${process.version}: ${servers.map(({ variant, command }) => (command === "" ? variant : `${variant} \`${command}\``)).join(", ")}.`,
		"",
		"The same document load with a Googlebot user agent, which a server may answer with its bot path.",
		"",
		"Last byte is the time to the document's last byte. It has no budget yet.",
		"",
		tableRow(["Variant", "TTFB", "FCP", "LCP", "Last byte"]),
		tableRow(["---", "---:", "---:", "---:", "---:"]),
		...botRows.map((row) =>
			tableRow([
				row.variant,
				`${String(row.ttfbMs)} ms`,
				`${String(row.fcpMs)} ms`,
				`${String(row.lcpMs)} ms`,
				`${String(row.doneMs)} ms`,
			]),
		),
		tableRow([
			"ebi budget",
			`${String(botBudget.ttfbMs)} ms${botMisses.includes("ttfbMs") ? " ❌" : ""}`,
			"",
			`${String(botBudget.lcpMs)} ms${botMisses.includes("lcpMs") ? " ❌" : ""}`,
			"",
		]),
		"",
		botMisses.length === 0
			? "ebi's Googlebot row is within its budgets."
			: `ebi's Googlebot row misses its budget for ${botMisses.map((metric) => (metric === "ttfbMs" ? "TTFB" : "LCP")).join(", ")}.`,
		"",
		...(jsLineChanged
			? [
					`This branch changes the first-load JS line to ${String(jsLine)} B. ebi measures ${String(ebiRow?.jsGzipBytes)} B; the line must name that number${jsLineMiss ? " ❌" : ""}.`,
					"",
				]
			: []),
		...(values.slow
			? [
					`ebi: the prefetched click takes ${String(prefetchedOverStart)} ms more than TanStack Start's in this run; the budget is ${String(prefetchedVsStartMs)} ms${prefetchedOverStartMiss ? " ❌" : ""}.`,
					"",
				]
			: []),
		`ebi: a cold click into \`/deep\`, a client route that imports a chain of three chunks, takes ${String(chainMs)} ms; the budget is ${String(chainBudgetMs[profile])} ms${chainMiss ? " ❌" : ""}.`,
		"",
		`ebi: a prefetched click while an island in the page's layout waits ${String(HYDRATE_MS)} ms to hydrate takes ${String(hydratingMs)} ms, in the ${String(hydratingRuns)} of ${String(rounds)} runs where the island was held until the page showed or the page waited for it. A time near ${String(HYDRATE_MS)} ms means that the navigation waits for the island.`,
		"",
		`ebi: \`/endpoints\` sends its first byte to this profile's Googlebot in ${String(botFirstByte)} ms, from Node with no throttle; the budget is ${String(botFirstByteBudgetMs)} ms${botFirstByteMiss ? " ❌" : ""}.`,
		"",
		`ebi: a document with no PPR shell and a boundary of 1 s (the site fixture's \`/pricing?__noppr\`) sends its first byte in ${String(noShellMs)} ms; the budget is ${String(noShellFirstByteBudgetMs)} ms${noShellMiss ? " ❌" : ""}.`,
		"",
	].join("\n"),
);
if (values.json != null) {
	writeFileSync(
		values.json,
		JSON.stringify(
			{
				profile,
				rounds,
				node: process.version,
				servers,
				rows,
				botRows,
				botFirstByteSamples,
				samples,
				noShellSamples,
			},
			null,
			2,
		),
	);
}
if (
	values.check &&
	(misses.length > 0 ||
		botMisses.length > 0 ||
		botFirstByteMiss ||
		chainMiss ||
		prefetchedOverStartMiss ||
		noShellMiss ||
		jsLineMiss)
) {
	process.exitCode = 1;
}
