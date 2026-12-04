// Measures the app fixture against its React Router 8 twin in a real browser: the Core Web Vitals of
// a document load, JavaScript per page, navigation latency cold and after a hover prefetch, and the
// requests that each navigation makes. The desktop run also measures each server's throughput for
// the `/endpoints` document. Run `pnpm run build` first.
//
//   node ./test/bench.ts [--rounds 5] [--slow] [--json <file>] [--check]
//
// `--slow` emulates a mobile device as Lighthouse does: a 412 × 823 viewport, 150 ms round trip,
// 1.6 Mbps down, and a 4x slower CPU. `--check` exits with 1 when ebi misses a budget in
// `test/bench-budgets.ts`.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

import { chromium } from "playwright";
import type { Browser, Page } from "playwright";

import {
	budgets,
	chainBudgetMs,
	noShellFirstByteBudgetMs,
	serverCpuVsBest,
} from "./bench-budgets.ts";
import type { Metric } from "./bench-budgets.ts";
import { buildFixture, serveFixture } from "./harness.ts";
import type { Served } from "./harness.ts";
import { installVitals, readVitals } from "./vitals.ts";
import type { Vitals } from "./vitals.ts";

const { values } = parseArgs({
	options: {
		rounds: { type: "string", default: "5" },
		slow: { type: "boolean", default: false },
		json: { type: "string" },
		check: { type: "boolean", default: false },
	},
});
const rounds = Number(values.rounds);
const profile = values.slow ? "mobile" : "desktop";

type Variant = { name: string; fixture: string };
const variants: Variant[] = [
	{ name: "ebi", fixture: "app" },
	{ name: "react-router 8", fixture: "app-rr8" },
	{ name: "tanstack start", fixture: "app-start" },
	{ name: "next.js 16", fixture: "app-next" },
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
};

/** How long the island of the hydrating row waits to hydrate after the click. */
const HYDRATE_MS = 1000;

async function openPage(
	browser: Browser,
	url: string,
	before?: (page: Page) => Promise<void>,
): Promise<{ page: Page; requests: string[]; scripts: Buffer[] }> {
	const context = await browser.newContext(
		values.slow
			? { viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75 }
			: { viewport: { width: 1350, height: 900 } },
	);
	const page = await context.newPage();
	await installVitals(page);
	if (values.slow) {
		const cdp = await context.newCDPSession(page);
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
	await page.goto(url, { waitUntil: "networkidle" });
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
		const held = await openPage(browser, `${heldUrl}/held/one`, async (page) => {
			await page.addInitScript(() => {
				const release: Record<string, () => void> = {};
				const gates = {
					url: new Promise<void>((resolve) => {
						release.url = resolve;
					}),
				};
				Object.assign(globalThis, { ebiGates: gates, ebiRelease: release });
			});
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
	};
}

/** The clients that send requests at the same time in the throughput run. */
const CONCURRENCY = 50;

type Throughput = {
	variant: string;
	rps: number;
	p50Ms: number;
	p99Ms: number;
	/** CPU time that the server's processes spend on one request. */
	cpuMsPerRequest: number;
};

/**
 * The CPU time, in ms, of a process and its children, read from `/proc`. Why the children: `next
 * start` serves from a worker process. `NaN` where there is no `/proc`.
 */
function cpuMs(pid: number): number {
	try {
		// Fields 14 and 15 of `stat`, after the command name in parentheses: user and system time in ticks of 10 ms.
		const stat = readFileSync(`/proc/${String(pid)}/stat`, "utf8");
		const [utime = 0, stime = 0] = stat
			.slice(stat.lastIndexOf(")") + 2)
			.split(" ")
			.slice(11, 13)
			.map(Number);
		const children = readdirSync(`/proc/${String(pid)}/task`).flatMap((task) =>
			readFileSync(`/proc/${String(pid)}/task/${task}/children`, "utf8")
				.split(" ")
				.filter(Boolean)
				.map(Number),
		);
		return (utime + stime) * 10 + children.reduce((sum, child) => sum + cpuMs(child), 0);
	} catch {
		return Number.NaN;
	}
}

/** Sends `GET /endpoints` with `CONCURRENCY` clients for `ms`, and returns each latency. */
async function hammer(url: string, ms: number): Promise<number[]> {
	const end = performance.now() + ms;
	const latencies: number[] = [];
	await Promise.all(
		Array.from({ length: CONCURRENCY }, async () => {
			while (performance.now() < end) {
				const start = performance.now();
				// oxlint-disable-next-line no-await-in-loop -- each client sends its next request when the last one ends.
				const response = await fetch(`${url}/endpoints`);
				// oxlint-disable-next-line no-await-in-loop -- the time includes the whole body.
				await response.arrayBuffer();
				if (response.status !== 200) {
					throw new Error(`${url}/endpoints sent ${String(response.status)}`);
				}
				latencies.push(performance.now() - start);
			}
		}),
	);
	return latencies;
}

/** The rounds of the throughput run. Each round loads each server for `ROUND_MS`, one at a time. */
const CPU_ROUNDS = 7;
const ROUND_MS = 1000;

type Rounds = { rows: Throughput[]; reference: string; cpuRatios: number[] };

/**
 * Loads each server in turn for `CPU_ROUNDS` rounds. Returns each server's throughput, and for each
 * round the ratio of ebi's CPU per request to the reference's: the other variant whose median is
 * the lowest. Why rounds: one 5 s sample of each server, one after the other, put noise of its own
 * in each sample. A low sample of the reference made a high ratio, and the ratio moved from 1.16 to
 * 1.60 between runs with no change in the code. In a round, ebi and the reference load within
 * seconds of each other, and the median of the rounds' ratios drops a round that other work hit.
 */
async function throughput(names: string[], servers: Served[]): Promise<Rounds> {
	for (const { url } of servers) {
		// oxlint-disable-next-line no-await-in-loop -- one server at a time, so the servers share no CPU.
		await hammer(url, 1000);
	}
	const latencies = servers.map((): number[] => []);
	const cpu = servers.map((): number[] => []);
	for (let round = 0; round < CPU_ROUNDS; round += 1) {
		for (let step = 0; step < servers.length; step += 1) {
			// Why the rotation: a server does not always load just after the same one.
			const index = (round + step) % servers.length;
			const { url, pid } = servers[index] ?? { url: "", pid: 0 };
			const before = cpuMs(pid);
			// oxlint-disable-next-line no-await-in-loop -- one server at a time, so the servers share no CPU.
			const times = await hammer(url, ROUND_MS);
			latencies[index]?.push(...times);
			cpu[index]?.push((cpuMs(pid) - before) / times.length);
		}
	}
	const medians = cpu.map((perRound) => median(perRound));
	const others = medians.slice(1);
	const reference = 1 + others.indexOf(Math.min(...others));
	const rows = names.map((variant, index) => {
		const sorted = (latencies[index] ?? []).toSorted((a, b) => a - b);
		const at = (share: number): number =>
			Math.round(sorted[Math.floor((sorted.length - 1) * share)] ?? Number.NaN);
		return {
			variant,
			rps: Math.round(sorted.length / ((CPU_ROUNDS * ROUND_MS) / 1000)),
			p50Ms: at(0.5),
			p99Ms: at(0.99),
			cpuMsPerRequest: Math.round((medians[index] ?? Number.NaN) * 100) / 100,
		};
	});
	const cpuRatios = (cpu[0] ?? []).map(
		(ebi, round) => ebi / (cpu[reference]?.[round] ?? Number.NaN),
	);
	return { rows, reference: names[reference] ?? "", cpuRatios };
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
await buildFixture("site");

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
let servers: Throughput[] = [];
let cpuRatios: number[] = [];
let cpuReference = "";
try {
	for (let round = 0; round < rounds; round += 1) {
		for (const [index, variant] of variants.entries()) {
			// oxlint-disable-next-line no-await-in-loop -- one page at a time, so the variants share no CPU.
			samples.push(
				await measure(browser, variant, { url: served[index]?.url ?? "", heldUrl: heldServer.url }),
			);
		}
	}
	// Why desktop only: the mobile profile throttles the browser, not the server.
	if (!values.slow) {
		({
			rows: servers,
			reference: cpuReference,
			cpuRatios,
		} = await throughput(
			variants.map((variant) => variant.name),
			served,
		));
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
	const pick = (key: Exclude<keyof Sample, "variant">): number =>
		median(own.map((sample) => sample[key]));
	return {
		variant: variant.name,
		jsGzipKB: Math.round(pick("jsGzipBytes") / 102.4) / 10,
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

const columns: { metric: Metric; label: string; unit: string }[] = [
	{ metric: "ttfbMs", label: "TTFB", unit: " ms" },
	{ metric: "fcpMs", label: "FCP", unit: " ms" },
	{ metric: "lcpMs", label: "LCP", unit: " ms" },
	{ metric: "cls", label: "CLS", unit: "" },
	{ metric: "tbtMs", label: "TBT", unit: " ms" },
	{ metric: "inpMs", label: "INP", unit: " ms" },
	{ metric: "jsGzipKB", label: "JS (gzip)", unit: " KB" },
	{ metric: "coldMs", label: "Cold nav", unit: " ms" },
	{ metric: "coldRequests", label: "Requests", unit: "" },
	{ metric: "prefetchedMs", label: "Prefetched nav", unit: " ms" },
	{ metric: "prefetchedRequests", label: "Requests", unit: "" },
];
const budget = budgets[profile];
const ebiRow = rows[0];
const misses = columns.filter(({ metric }) => ebiRow != null && ebiRow[metric] > budget[metric]);
const cpuRatio = median(cpuRatios);
const cpuMiss = cpuRatio > serverCpuVsBest;
const chainMs = Math.round(
	median(samples.filter((sample) => sample.variant === "ebi").map((sample) => sample.chainColdMs)),
);
const chainMiss = chainMs > chainBudgetMs[profile];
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
		`ebi: a cold click into \`/deep\`, a client route that imports a chain of three chunks, takes ${String(chainMs)} ms; the budget is ${String(chainBudgetMs[profile])} ms${chainMiss ? " ❌" : ""}.`,
		"",
		`ebi: a prefetched click while an island in the page's layout waits ${String(HYDRATE_MS)} ms to hydrate takes ${String(hydratingMs)} ms, in the ${String(hydratingRuns)} of ${String(rounds)} runs where the island was held until the page showed or the page waited for it. A time near ${String(HYDRATE_MS)} ms means that the navigation waits for the island.`,
		"",
		`ebi: a document with no PPR shell and a boundary of 1 s (the site fixture's \`/pricing?__noppr\`) sends its first byte in ${String(noShellMs)} ms; the budget is ${String(noShellFirstByteBudgetMs)} ms${noShellMiss ? " ❌" : ""}.`,
		"",
		...(servers.length === 0
			? []
			: [
					`### Server throughput, \`GET /endpoints\` at concurrency ${String(CONCURRENCY)}, ${String(CPU_ROUNDS)} rounds of ${String(ROUND_MS / 1000)} s`,
					"",
					"Each server runs in its own process. The fixture API waits 50 ms for the list, so no server passes about 1,000 requests/s; the CPU time per request shows the cost of a render.",
					"",
					tableRow(["Variant", "Requests/s", "p50", "p99", "Server CPU per request"]),
					tableRow(["---", "---:", "---:", "---:", "---:"]),
					...servers.map((row) =>
						tableRow([
							row.variant,
							String(row.rps),
							`${String(row.p50Ms)} ms`,
							`${String(row.p99Ms)} ms`,
							`${String(row.cpuMsPerRequest)} ms`,
						]),
					),
					"",
					`ebi uses ${cpuRatio.toFixed(2)}× the server CPU per request of ${cpuReference}, the median of ${String(cpuRatios.length)} rounds (${cpuRatios.map((ratio) => ratio.toFixed(2)).join(", ")}); the budget is ${String(serverCpuVsBest)}×${cpuMiss ? " ❌" : ""}.`,
					"",
				]),
	].join("\n"),
);
if (values.json != null) {
	writeFileSync(
		values.json,
		JSON.stringify({ profile, rounds, rows, servers, cpuRatios, samples, noShellSamples }, null, 2),
	);
}
if (values.check && (misses.length > 0 || cpuMiss || chainMiss || noShellMiss)) {
	process.exitCode = 1;
}
