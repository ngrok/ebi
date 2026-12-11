// Measures the app fixture against its React Router 8 twin in a real browser: the Core Web Vitals of
// a document load, JavaScript per page, navigation latency cold and after a hover prefetch, and the
// requests that each navigation makes. The desktop run also measures each server's throughput for
// the `/endpoints` document. Each page sends a Chrome user agent, and a row loads the page with a
// Googlebot user agent. Run `pnpm run build` first.
//
//   node ./test/bench.ts [--rounds 5] [--slow] [--json <file>] [--check]
//
// `--slow` emulates a mobile device as Lighthouse does: a 412 × 823 viewport, 150 ms round trip,
// 1.6 Mbps down, and a 4x slower CPU. `--check` exits with 1 when ebi misses a budget in
// `test/bench-budgets.ts`.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";

import { chromium } from "playwright";
import type { Browser, Page } from "playwright";

import {
	botBudgets,
	botFirstByteBudgetMs,
	budgets,
	chainBudgetMs,
	noShellFirstByteBudgetMs,
	serverCpuVsBase,
} from "./bench-budgets.ts";
import type { Metric } from "./bench-budgets.ts";
import { buildFixture, cpuMs, pinToCpus, serveFixture, splitCores } from "./harness.ts";
import type { Served } from "./harness.ts";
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
	/** The same document load with a Googlebot user agent. */
	bot: Pick<Vitals, "ttfbMs" | "fcpMs" | "lcpMs">;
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
		bot: { ttfbMs, fcpMs, lcpMs },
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

/** The user agent of the throughput run: desktop Chrome, as a browser sends. */
const SERVER_USER_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

/** Sends `GET /endpoints` with `CONCURRENCY` clients for `ms`, and returns each latency. */
async function hammer(url: string, ms: number): Promise<number[]> {
	const end = performance.now() + ms;
	const latencies: number[] = [];
	await Promise.all(
		Array.from({ length: CONCURRENCY }, async () => {
			while (performance.now() < end) {
				const start = performance.now();
				// oxlint-disable-next-line no-await-in-loop -- each client sends its next request when the last one ends.
				// Why the user agent: Node's own, `node`, is a bot to `isbot`.
				const response = await fetch(`${url}/endpoints`, {
					headers: { "user-agent": SERVER_USER_AGENT },
				});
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

/** The unmeasured load of each server just after it starts. Why 3 s: TanStack Start's CPU per request still fell 25% in its second second. */
const WARM_MS = 3000;
/** The unmeasured load just before each measured window, so the server is in its loaded state again. */
const REWARM_MS = 1000;
/** A server is quiet when it uses less than this CPU time in `QUIET_STEP_MS`. */
const QUIET_CPU_MS = 2;
const QUIET_STEP_MS = 100;
/** The longest wait for a server to get quiet after its window. */
const QUIET_MAX_MS = 3000;

/** Resolves when the server uses almost no CPU, so its work after the load is done. */
async function quiet(pid: number): Promise<void> {
	const end = performance.now() + QUIET_MAX_MS;
	let last = cpuMs(pid);
	while (performance.now() < end) {
		// oxlint-disable-next-line no-await-in-loop -- one read for each step.
		await sleep(QUIET_STEP_MS);
		const now = cpuMs(pid);
		if (now - last < QUIET_CPU_MS) {
			return;
		}
		last = now;
	}
}

type Load = {
	/** The CPU time over the requests of each server, in all processes. `NaN` when a read failed. */
	cost: number[];
	/** The same for each process, to show the spread. */
	costs: number[][];
	latencies: number[][];
	/** The time of each server's measured windows. */
	elapsed: number[];
};

/**
 * Starts a new process of each server `processes` times, warms each, and loads each in turn for
 * `windowMs`, `turns` times. Why each choice, each measured on GitHub's runners, where two
 * processes of one ebi build read 0.93 of each other before:
 *
 * - The servers run on the two threads of one core, and this process on the other cores. Without it,
 *   a server sometimes ran beside the load on one core and read up to 0.3 higher.
 * - A window counts the server's CPU until it is quiet. Its garbage collection runs after the load
 *   stops, and it went into the next server's window on the same core.
 * - The order is a cycle, forward in one process and back in the next, so no server follows its own
 *   window. A server that followed itself read 7% lower than one that followed another server.
 */
async function loadInTurn(
	serve: (() => Promise<Served>)[],
	{ processes, turns, windowMs }: { processes: number; turns: number; windowMs: number },
): Promise<Load> {
	const cores = splitCores();
	if (cores != null) {
		pinToCpus(process.pid, cores.client);
	}
	const cpu = serve.map((): number[][] => []);
	const counts = serve.map((): number[][] => []);
	const latencies = serve.map((): number[] => []);
	const elapsed = serve.map(() => 0);
	for (let run = 0; run < processes; run += 1) {
		const servers: Served[] = [];
		try {
			for (const start of serve) {
				// oxlint-disable-next-line no-await-in-loop -- each server starts alone.
				servers.push(await start());
			}
			for (const server of servers) {
				if (cores != null) {
					pinToCpus(server.pid, cores.server);
				}
				// oxlint-disable-next-line no-await-in-loop -- one server at a time, so the servers share no CPU.
				await hammer(server.url, WARM_MS);
				// oxlint-disable-next-line no-await-in-loop -- one server at a time.
				await quiet(server.pid);
			}
			const order = run % 2 === 0 ? [...serve.keys()] : [...serve.keys()].toReversed();
			for (const index of serve.keys()) {
				cpu[index]?.push([]);
				counts[index]?.push([]);
			}
			for (let turn = 0; turn < turns; turn += 1) {
				for (const index of order) {
					const { url, pid } = servers[index] ?? { url: "", pid: 0 };
					// oxlint-disable-next-line no-await-in-loop -- one server at a time, so the servers share no CPU.
					await hammer(url, REWARM_MS);
					const before = cpuMs(pid);
					const started = performance.now();
					// oxlint-disable-next-line no-await-in-loop -- one server at a time.
					const times = await hammer(url, windowMs);
					// Why the time of the call: `hammer` waits for the requests in flight at its deadline.
					elapsed[index] = (elapsed[index] ?? 0) + performance.now() - started;
					// oxlint-disable-next-line no-await-in-loop -- one server at a time.
					await quiet(pid);
					latencies[index]?.push(...times);
					cpu[index]?.at(-1)?.push(cpuMs(pid) - before);
					counts[index]?.at(-1)?.push(times.length);
				}
			}
		} finally {
			for (const server of servers) {
				server.close();
			}
		}
	}
	const sum = (numbers: number[]): number => numbers.reduce((total, number) => total + number, 0);
	// CPU per request. `NaN` when a `/proc` read failed or a window had no request.
	const costOf = (used: number[], done: number[]): number =>
		done.length === 0 || done.includes(0) ? Number.NaN : sum(used) / sum(done);
	return {
		cost: serve.map((_, index) => costOf((cpu[index] ?? []).flat(), (counts[index] ?? []).flat())),
		costs: serve.map((_, index) =>
			(cpu[index] ?? []).map((used, run) => costOf(used, counts[index]?.[run] ?? [])),
		),
		latencies,
		elapsed,
	};
}

/** Preloaded into the control's server: it spends `EBI_PLANTED_CPU_US` of CPU on each request. */
const plantUrl = new URL("planted-cpu.ts", import.meta.url).href;

/** The planted cost of the control: this share of ebi's CPU per request in the framework run. */
const PLANTED_SHARE = 0.1;

type ServerCpu = {
	rows: Throughput[];
	/** The other variant with the least CPU per request, or `undefined` when a sample failed. */
	reference: string | undefined;
	/** ebi's CPU per request over the reference's. `NaN` when a sample failed. */
	vsBest: number;
	/** ebi's CPU per request over its merge base's, and the same for each process. `NaN` with no base. */
	vsBase: number;
	vsBaseRuns: number[];
	/** The planted control's CPU per request over ebi's. */
	controlVsEbi: number;
	plantedUs: number;
};

/**
 * Measures the server CPU per request of each variant, and of ebi at its merge base and with a
 * planted cost. `base` is a built checkout of the merge base.
 */
async function serverCpu(base: string | undefined): Promise<ServerCpu> {
	const frameworks = await loadInTurn(
		variants.map((variant) => async () => serveFixture(variant.fixture)),
		{ processes: 2, turns: 2, windowMs: 1000 },
	);
	const rows = variants.map((variant, index) => {
		const sorted = (frameworks.latencies[index] ?? []).toSorted((a, b) => a - b);
		const at = (share: number): number =>
			Math.round(sorted[Math.floor((sorted.length - 1) * share)] ?? Number.NaN);
		return {
			variant: variant.name,
			rps: Math.round(sorted.length / ((frameworks.elapsed[index] ?? Number.NaN) / 1000)),
			p50Ms: at(0.5),
			p99Ms: at(0.99),
			cpuMsPerRequest: Math.round((frameworks.cost[index] ?? Number.NaN) * 100) / 100,
		};
	});
	const others = frameworks.cost.slice(1);
	const reference = others.every((cost) => Number.isFinite(cost))
		? 1 + others.indexOf(Math.min(...others))
		: -1;
	const vsBest = (frameworks.cost[0] ?? Number.NaN) / (frameworks.cost[reference] ?? Number.NaN);
	if (base == null) {
		return {
			rows,
			reference: variants[reference]?.name,
			vsBest,
			vsBase: Number.NaN,
			vsBaseRuns: [],
			controlVsEbi: Number.NaN,
			plantedUs: Number.NaN,
		};
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the merge base's own harness.
	const baseHarness = (await import(pathToFileURL(join(base, "test", "harness.ts")).href)) as {
		buildFixture: typeof buildFixture;
		serveFixture: typeof serveFixture;
	};
	await baseHarness.buildFixture("app");
	const plantedUs = (frameworks.cost[0] ?? Number.NaN) * 1000 * PLANTED_SHARE;
	const planted = async (): Promise<Served> => {
		const before = { ...process.env };
		// Why the environment: `serveFixture` gives it to the server.
		Object.assign(process.env, {
			NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${plantUrl}`,
			EBI_PLANTED_CPU_US: String(plantedUs),
		});
		try {
			return await serveFixture("app");
		} finally {
			for (const name of ["NODE_OPTIONS", "EBI_PLANTED_CPU_US"]) {
				if (before[name] == null) {
					Reflect.deleteProperty(process.env, name);
				} else {
					process.env[name] = before[name];
				}
			}
		}
	};
	const ebi = await loadInTurn(
		[async () => serveFixture("app"), async () => baseHarness.serveFixture("app"), planted],
		{ processes: 4, turns: 3, windowMs: 1500 },
	);
	const [head = Number.NaN, atBase = Number.NaN, control = Number.NaN] = ebi.cost;
	return {
		rows,
		reference: variants[reference]?.name,
		vsBest,
		vsBase: head / atBase,
		vsBaseRuns: (ebi.costs[0] ?? []).map((cost, run) => cost / (ebi.costs[1]?.[run] ?? Number.NaN)),
		controlVsEbi: control / head,
		plantedUs,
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
let servers: Throughput[] = [];
let cpu: ServerCpu | undefined;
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
	// Why desktop only: the mobile profile throttles the browser, not the server.
	if (!values.slow) {
		cpu = await serverCpu(values.base);
		servers = cpu.rows;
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
// Why `!(… <= …)`: on Linux, a ratio that is not a number comes from a failed sample, and it must
// not pass. Other systems have no `/proc`, so the CPU time is not known there.
const measuresCpu = cpu != null && process.platform === "linux" && values.base != null;
const cpuMiss = measuresCpu && !((cpu?.vsBase ?? Number.NaN) <= serverCpuVsBase);
/** The control fails the check when the bench sees less than half of its planted cost. */
const controlMiss = measuresCpu && !((cpu?.controlVsEbi ?? Number.NaN) >= 1 + PLANTED_SHARE / 2);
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
		"The same document load with a Googlebot user agent, which a server may answer with its bot path.",
		"",
		tableRow(["Variant", "TTFB", "FCP", "LCP"]),
		tableRow(["---", "---:", "---:", "---:"]),
		...botRows.map((row) =>
			tableRow([
				row.variant,
				`${String(row.ttfbMs)} ms`,
				`${String(row.fcpMs)} ms`,
				`${String(row.lcpMs)} ms`,
			]),
		),
		tableRow([
			"ebi budget",
			`${String(botBudget.ttfbMs)} ms${botMisses.includes("ttfbMs") ? " ❌" : ""}`,
			"",
			`${String(botBudget.lcpMs)} ms${botMisses.includes("lcpMs") ? " ❌" : ""}`,
		]),
		"",
		botMisses.length === 0
			? "ebi's Googlebot row is within its budgets."
			: `ebi's Googlebot row misses its budget for ${botMisses.map((metric) => (metric === "ttfbMs" ? "TTFB" : "LCP")).join(", ")}.`,
		"",
		`ebi: a cold click into \`/deep\`, a client route that imports a chain of three chunks, takes ${String(chainMs)} ms; the budget is ${String(chainBudgetMs[profile])} ms${chainMiss ? " ❌" : ""}.`,
		"",
		`ebi: a prefetched click while an island in the page's layout waits ${String(HYDRATE_MS)} ms to hydrate takes ${String(hydratingMs)} ms, in the ${String(hydratingRuns)} of ${String(rounds)} runs where the island was held until the page showed or the page waited for it. A time near ${String(HYDRATE_MS)} ms means that the navigation waits for the island.`,
		"",
		`ebi: \`/endpoints\` sends its first byte to this profile's Googlebot in ${String(botFirstByte)} ms, from Node with no throttle; the budget is ${String(botFirstByteBudgetMs)} ms${botFirstByteMiss ? " ❌" : ""}.`,
		"",
		`ebi: a document with no PPR shell and a boundary of 1 s (the site fixture's \`/pricing?__noppr\`) sends its first byte in ${String(noShellMs)} ms; the budget is ${String(noShellFirstByteBudgetMs)} ms${noShellMiss ? " ❌" : ""}.`,
		"",
		...(servers.length === 0
			? []
			: [
					`### Server throughput, \`GET /endpoints\` at concurrency ${String(CONCURRENCY)}`,
					"",
					"Each server runs in its own process. The fixture API waits 50 ms for the list, so no server passes about 1,000 requests/s; the CPU time per request shows the cost of a render. The CPU time differs by the runner's CPU model, and so does the ratio of two frameworks.",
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
					`ebi uses ${(cpu?.vsBest ?? Number.NaN).toFixed(2)}× the server CPU per request of ${cpu?.reference ?? "the best other variant (a sample failed)"}.`,
					"",
					values.base == null
						? "No merge base (`--base`), so the server CPU check did not run."
						: `ebi uses ${(cpu?.vsBase ?? Number.NaN).toFixed(3)}× the server CPU per request of its merge base (each process: ${(cpu?.vsBaseRuns ?? []).map((ratio) => ratio.toFixed(3)).join(", ")}). The budget is ${String(serverCpuVsBase)}×${cpuMiss ? " ❌" : ""}. A control with a planted cost of ${(cpu?.plantedUs ?? Number.NaN).toFixed(0)} µs per request (${String(PLANTED_SHARE * 100)}%) reads ${(cpu?.controlVsEbi ?? Number.NaN).toFixed(3)}×; it must read at least ${String(1 + PLANTED_SHARE / 2)}×${controlMiss ? " ❌" : ""}.`,
					"",
				]),
	].join("\n"),
);
if (values.json != null) {
	writeFileSync(
		values.json,
		JSON.stringify(
			{
				profile,
				rounds,
				rows,
				botRows,
				botFirstByteSamples,
				servers,
				cpu:
					cpu == null
						? null
						: {
								reference: cpu.reference,
								vsBest: cpu.vsBest,
								vsBase: cpu.vsBase,
								vsBaseRuns: cpu.vsBaseRuns,
								controlVsEbi: cpu.controlVsEbi,
								plantedUs: cpu.plantedUs,
							},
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
		cpuMiss ||
		controlMiss ||
		chainMiss ||
		noShellMiss)
) {
	process.exitCode = 1;
}
