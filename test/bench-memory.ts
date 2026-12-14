// Measures the memory of each variant of the app fixture, and whether it grows with use: the server
// process under load, and the page in a real browser while a visitor goes between two pages. Each
// number is read after a forced collection. Run `pnpm run build` first.
//
//   node ./test/bench-memory.ts [--json <file>] [--check] [--built]
//
// `--check` exits with 1 when ebi misses a budget in `test/bench-budgets.ts`, or when the control does not show its
// planted leak. `--built` skips the fixture builds, for a run just after `test/bench.ts`.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { chromium } from "playwright";
import type { Browser } from "playwright";

import { memoryBudgets as budgets } from "./bench-budgets.ts";
import { buildFixture, serveFixture } from "./harness.ts";
import type { ProbeMemory } from "./memory-probe.ts";

const { values } = parseArgs({
	options: {
		json: { type: "string" },
		check: { type: "boolean", default: false },
		built: { type: "boolean", default: false },
	},
});

type Variant = { name: string; fixture: string };
const variants: Variant[] = [
	{ name: "ebi", fixture: "app" },
	{ name: "react-router 8", fixture: "app-rr8" },
	{ name: "tanstack start", fixture: "app-start" },
	{ name: "next.js 16", fixture: "app-next" },
];

const MB = 1024 * 1024;

/**
 * The slope of the line of least squares through the points: how much `y` grows for each `x`. Why
 * not the last value minus the first: one collection that frees late moves one point, not the line.
 */
function slope(points: readonly (readonly [number, number])[]): number {
	const meanX = points.reduce((sum, [x]) => sum + x, 0) / points.length;
	const meanY = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
	const spread = points.reduce((sum, [x]) => sum + (x - meanX) ** 2, 0);
	return points.reduce((sum, [x, y]) => sum + (x - meanX) * (y - meanY), 0) / spread;
}

// ---------- server ----------

/** The clients that send requests at the same time. */
const CONCURRENCY = 50;
/** The requests before the first read: the server loads its code and fills its pools. */
const SERVER_WARM = 4000;
/** The reads after the warm-up, and the requests before each. */
const SERVER_WINDOWS = 5;
const SERVER_WINDOW = 2000;
/** What the control's server keeps for each request. */
const PLANTED_BYTES = 1024;

/** Why Chrome's: a server reads a request with no browser's user agent as a bot's, and waits for each boundary. */
const USER_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const probeUrl = pathToFileURL(join(import.meta.dirname, "memory-probe.ts")).href;

/** Sends `count` requests for `/endpoints` with `CONCURRENCY` clients. */
async function load(url: string, count: number): Promise<void> {
	let left = count;
	await Promise.all(
		Array.from({ length: CONCURRENCY }, async () => {
			while (left > 0) {
				left -= 1;
				const response = await fetch(`${url}/endpoints`, { headers: { "user-agent": USER_AGENT } });
				await response.arrayBuffer();
				if (response.status !== 200) {
					throw new Error(`${url}/endpoints sent ${String(response.status)}`);
				}
			}
		}),
	);
}

/**
 * The memory of each process of a server, added up. A process that is gone counts as nothing.
 * `settled` reads after V8 gave its free pages back, which the RSS needs.
 */
async function readProbes(directory: string, read: "" | "settled" = ""): Promise<ProbeMemory> {
	const each = await Promise.all(
		readdirSync(directory).map(async (pid): Promise<ProbeMemory | undefined> => {
			const port = readFileSync(join(directory, pid), "utf8");
			try {
				return (await (await fetch(`http://127.0.0.1:${port}/${read}`)).json()) as ProbeMemory;
			} catch {
				return undefined;
			}
		}),
	);
	const alive = each.filter((memory) => memory != null);
	if (alive.length === 0) {
		throw new Error(`no process of the server answered its memory probe in ${directory}`);
	}
	return {
		heap: alive.reduce((sum, memory) => sum + memory.heap, 0),
		rss: alive.reduce((sum, memory) => sum + memory.rss, 0),
		leaked: alive.reduce((sum, memory) => sum + memory.leaked, 0),
	};
}

/**
 * The anonymous part and the file part of a server's RSS, in bytes, added up over its processes.
 * `NaN` where there is no `/proc`. The anonymous part is the memory that the process allocated. The
 * file part is the pages of the Node.js binary and its libraries. Why: when the RSS is off, the two
 * parts show which kind of memory moved.
 */
function rssParts(directory: string): { anon: number; file: number } {
	if (!existsSync("/proc/self/status")) {
		return { anon: Number.NaN, file: Number.NaN };
	}
	const parts = { anon: 0, file: 0 };
	// Why the names: the probe of each process writes a file with its process id as the name.
	for (const pid of readdirSync(directory)) {
		try {
			const status = readFileSync(`/proc/${pid}/status`, "utf8");
			parts.anon += Number(/^RssAnon:\s+(?<kB>\d+) kB$/mu.exec(status)?.groups?.kB) * 1024;
			parts.file += Number(/^RssFile:\s+(?<kB>\d+) kB$/mu.exec(status)?.groups?.kB) * 1024;
		} catch {
			// A process that is gone counts as nothing, as in `readProbes`.
		}
	}
	return parts;
}

type ServerRow = {
	variant: string;
	/** The heap in use after the warm-up. */
	heapMB: number;
	/** The resident set size after the last request, when V8 gave its free pages back. */
	rssMB: number;
	/** The anonymous part and the file part of that RSS. */
	rssAnonMB: number;
	rssFileMB: number;
	/** How much the heap in use grows for each request after the warm-up. */
	growthBytes: number;
	/** The heap in use at each read, for the samples file. */
	heapBytes: number[];
	/** The requests that the planted leak counted. */
	leaked: number;
};

/** Starts a variant's server with the memory probe in each of its processes, loads it, and reads it. */
async function serverMemory(variant: Variant, plantedBytes = 0): Promise<ServerRow> {
	const directory = mkdtempSync(join(tmpdir(), "ebi-memory-"));
	const before = { ...process.env };
	// Why the environment: `serveFixture` gives it to the server, and the server to its children.
	Object.assign(process.env, {
		NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${probeUrl}`,
		EBI_MEMORY_DIR: directory,
		EBI_MEMORY_LEAK: String(plantedBytes),
	});
	let server: Awaited<ReturnType<typeof serveFixture>>;
	try {
		server = await serveFixture(variant.fixture);
	} finally {
		for (const name of ["NODE_OPTIONS", "EBI_MEMORY_DIR", "EBI_MEMORY_LEAK"]) {
			if (before[name] == null) {
				Reflect.deleteProperty(process.env, name);
			} else {
				process.env[name] = before[name];
			}
		}
	}
	try {
		await load(server.url, SERVER_WARM);
		const reads = [await readProbes(directory)];
		for (let window = 0; window < SERVER_WINDOWS; window += 1) {
			await load(server.url, SERVER_WINDOW);
			reads.push(await readProbes(directory));
		}
		const last = reads.at(-1);
		// Why after the last heap read: the settled read drops compiled code, which moves the heap.
		const settled = await readProbes(directory, "settled");
		const parts = rssParts(directory);
		return {
			variant: variant.name,
			heapMB: Math.round(((reads[0]?.heap ?? Number.NaN) / MB) * 10) / 10,
			rssMB: Math.round((settled.rss / MB) * 10) / 10,
			rssAnonMB: Math.round((parts.anon / MB) * 10) / 10,
			rssFileMB: Math.round((parts.file / MB) * 10) / 10,
			growthBytes: Math.round(slope(reads.map((read, at) => [at * SERVER_WINDOW, read.heap]))),
			heapBytes: reads.map((read) => read.heap),
			leaked: last?.leaked ?? 0,
		};
	} finally {
		server.close();
		rmSync(directory, { recursive: true, force: true });
	}
}

// ---------- page ----------

/**
 * The round trips before the first read. Why 30: each one adds two history entries, and a router
 * can keep a page or a scroll offset for each of its last entries. ebi keeps 50 offsets, so its
 * memory grows until entry 50, by design.
 */
const PAGE_WARM = 30;
/** The reads after the warm-up, and the round trips before each. */
const PAGE_WINDOWS = 4;
const PAGE_WINDOW = 10;

type PageRead = { heap: number; nodes: number; listeners: number };

type PageRow = {
	variant: string;
	/** The page's JavaScript heap in use after the warm-up. */
	heapMB: number;
	/** How much the heap in use grows for each navigation after the warm-up. */
	growthKB: number;
	/** The DOM nodes and the event listeners that stay for each navigation after the warm-up. */
	nodesGrowth: number;
	listenersGrowth: number;
	reads: PageRead[];
};

/** Goes from the list to one endpoint and back, with clicks, and reads the page's memory. */
async function pageMemory(browser: Browser, variant: Variant): Promise<PageRow> {
	const server = await serveFixture(variant.fixture);
	const context = await browser.newContext({ viewport: { width: 1350, height: 900 } });
	try {
		const page = await context.newPage();
		const cdp = await context.newCDPSession(page);
		await page.goto(`${server.url}/endpoints`, { waitUntil: "networkidle" });
		// Why locators and not `waitForSelector`: it returns a handle that keeps its element, and with
		// it the DOM of a page that is gone, so each round trip would read as 65 leaked nodes.
		const one = page.locator('a[href="/endpoints/ep_0003"]');
		const list = page.locator('a[href="/endpoints"]').first();
		const shown = page.locator("#endpoint");
		const trips = async (count: number): Promise<void> => {
			for (let trip = 0; trip < count; trip += 1) {
				await one.click();
				await shown.waitFor();
				await list.click();
				await one.waitFor();
			}
		};
		const read = async (): Promise<PageRead> => {
			// Why wait first: a prefetch or a query that the last click started holds memory until it ends.
			await page.waitForLoadState("networkidle");
			await cdp.send("HeapProfiler.collectGarbage");
			const { usedSize } = await cdp.send("Runtime.getHeapUsage");
			const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
			return { heap: usedSize, nodes, listeners: jsEventListeners };
		};
		await trips(PAGE_WARM);
		const reads = [await read()];
		for (let window = 0; window < PAGE_WINDOWS; window += 1) {
			await trips(PAGE_WINDOW);
			reads.push(await read());
		}
		// Each round trip is two navigations.
		const perNavigation = (pick: (read: PageRead) => number): number =>
			slope(reads.map((item, at) => [at * PAGE_WINDOW * 2, pick(item)]));
		return {
			variant: variant.name,
			heapMB: Math.round(((reads[0]?.heap ?? Number.NaN) / MB) * 10) / 10,
			growthKB: Math.round((perNavigation((item) => item.heap) / 1024) * 10) / 10,
			nodesGrowth: Math.round(perNavigation((item) => item.nodes) * 10) / 10,
			listenersGrowth: Math.round(perNavigation((item) => item.listeners) * 10) / 10,
			reads,
		};
	} finally {
		await context.close();
		server.close();
	}
}

// ---------- run ----------

if (!values.built) {
	for (const variant of variants) {
		// The builds prerender in this process, one at a time.
		await buildFixture(variant.fixture);
	}
}
const servers: ServerRow[] = [];
for (const variant of variants) {
	// One server at a time, so the servers share no CPU.
	servers.push(await serverMemory(variant));
}
const control = await serverMemory(
	{ name: "ebi with a planted leak", fixture: "app" },
	PLANTED_BYTES,
);
const browser = await chromium.launch(
	process.env.EBI_CHROME == null ? {} : { executablePath: process.env.EBI_CHROME },
);
const pages: PageRow[] = [];
try {
	for (const variant of variants) {
		pages.push(await pageMemory(browser, variant));
	}
} finally {
	await browser.close();
}

const ebiServer = servers[0];
const ebiPage = pages[0];
/**
 * The control shows its leak when the bench reads at least 80% of what the server kept, over ebi's
 * own growth. Why 80%: the heap of one read can be a few kilobytes off.
 */
const controlShown =
	control.leaked >= SERVER_WARM + SERVER_WINDOWS * SERVER_WINDOW &&
	control.growthBytes - (ebiServer?.growthBytes ?? Number.NaN) >= PLANTED_BYTES * 0.8;
const checks: { label: string; value: number; budget: number; unit: string }[] = [
	{
		label: "server heap",
		value: ebiServer?.heapMB ?? Number.NaN,
		budget: budgets.serverHeapMB,
		unit: " MB",
	},
	{
		label: "server growth for each request",
		value: ebiServer?.growthBytes ?? Number.NaN,
		budget: budgets.serverGrowthBytes,
		unit: " B",
	},
	{
		label: "page heap",
		value: ebiPage?.heapMB ?? Number.NaN,
		budget: budgets.pageHeapMB,
		unit: " MB",
	},
	{
		label: "page growth for each navigation",
		value: ebiPage?.growthKB ?? Number.NaN,
		budget: budgets.pageGrowthKB,
		unit: " KB",
	},
	{
		label: "DOM nodes for each navigation",
		value: ebiPage?.nodesGrowth ?? Number.NaN,
		budget: budgets.pageNodesGrowth,
		unit: "",
	},
	{
		label: "event listeners for each navigation",
		value: ebiPage?.listenersGrowth ?? Number.NaN,
		budget: budgets.pageListenersGrowth,
		unit: "",
	},
];
// Why `!(<=)`: a `NaN` value must not pass.
const misses = checks.filter(({ value, budget }) => !(value <= budget));

// Why the runner: the RSS moves between runners, so each report says which CPU the run had.
const runner = { cpu: cpus()[0]?.model, cores: availableParallelism() };

function tableRow(cells: string[]): string {
	return `| ${cells.join(" | ")} |`;
}
process.stdout.write(
	[
		"## ebi memory benchmark",
		"",
		`### Server memory, \`GET /endpoints\` at concurrency ${String(CONCURRENCY)}`,
		"",
		`Each server gets ${String(SERVER_WARM)} requests, then ${String(SERVER_WINDOWS)} sets of ${String(SERVER_WINDOW)}. The heap is the JavaScript heap in use with the memory outside it that its objects hold, after a forced collection, added up over the server's processes. The growth is the slope of the heap over the sets. The RSS is one more read, after V8 gave its free pages back to the system. Its anonymous part is the memory that the process allocated, and its file part is the pages of the Node.js binary and its libraries. The RSS has no budget, because it moves between runners with the same code. This run: ${runner.cpu ?? "an unknown CPU"}, ${String(runner.cores)} cores.`,
		"",
		tableRow([
			"Variant",
			"Heap after warm-up",
			"RSS after the last set",
			"Anonymous part",
			"File part",
			"Growth for each request",
		]),
		tableRow(["---", "---:", "---:", "---:", "---:", "---:"]),
		...[...servers, control].map((row) =>
			tableRow([
				row.variant,
				`${String(row.heapMB)} MB`,
				`${String(row.rssMB)} MB`,
				`${String(row.rssAnonMB)} MB`,
				`${String(row.rssFileMB)} MB`,
				`${String(row.growthBytes)} B`,
			]),
		),
		tableRow([
			"ebi budget",
			`${String(budgets.serverHeapMB)} MB`,
			"none",
			"",
			"",
			`${String(budgets.serverGrowthBytes)} B`,
		]),
		"",
		`Control: the last server keeps ${String(PLANTED_BYTES)} B for each request on purpose. The bench ${controlShown ? "shows" : "does not show ❌"} that leak: ${String(control.growthBytes - (ebiServer?.growthBytes ?? Number.NaN))} B for each request over ebi's own growth, in ${String(control.leaked)} requests.`,
		"",
		"### Page memory, clicks between `/endpoints` and `/endpoints/ep_0003`",
		"",
		`Each page gets ${String(PAGE_WARM)} round trips, then ${String(PAGE_WINDOWS)} sets of ${String(PAGE_WINDOW)}. Each read follows a forced collection. The growth is the slope over the sets, for each navigation.`,
		"",
		tableRow(["Variant", "Heap after warm-up", "Heap growth", "DOM nodes", "Event listeners"]),
		tableRow(["---", "---:", "---:", "---:", "---:"]),
		...pages.map((row) =>
			tableRow([
				row.variant,
				`${String(row.heapMB)} MB`,
				`${String(row.growthKB)} KB`,
				String(row.nodesGrowth),
				String(row.listenersGrowth),
			]),
		),
		tableRow([
			"ebi budget",
			`${String(budgets.pageHeapMB)} MB`,
			`${String(budgets.pageGrowthKB)} KB`,
			String(budgets.pageNodesGrowth),
			String(budgets.pageListenersGrowth),
		]),
		"",
		misses.length === 0
			? "ebi is within each memory budget."
			: `ebi misses its budget for ${misses.map((miss) => `${miss.label} (${String(miss.value)}${miss.unit} over ${String(miss.budget)}${miss.unit})`).join(", ")}. ❌`,
		"",
	].join("\n"),
);
if (values.json != null) {
	writeFileSync(
		values.json,
		JSON.stringify({ runner, servers, control, controlShown, pages }, null, 2),
	);
}
if (values.check && (misses.length > 0 || !controlShown)) {
	process.exitCode = 1;
}
