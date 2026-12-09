// Load-tests the `/endpoints` document of the app fixture and its twins with `oha`, a native HTTP
// load generator: sustained requests per second, latency percentiles, errors, resident memory, and
// server CPU per request. Each server runs as one process. Run `pnpm run build` first.
//
//   node ./test/bench-load.ts [--seconds 10] [--json <file>]
//
// The fixture API waits 50 ms for the list, so at concurrency 50 no server passes about 1,000
// requests/s: that row shows latency at a fixed load. The saturation rows raise the concurrency
// until the server's CPU, not the API wait, sets the rate.
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { buildFixture, cpuMs, rssMB, serveFixture } from "./harness.ts";
import type { Served } from "./harness.ts";

const { values } = parseArgs({
	options: {
		seconds: { type: "string", default: "10" },
		json: { type: "string" },
	},
});
const seconds = Number(values.seconds);

const variants = [
	{ name: "ebi", fixture: "app" },
	{ name: "tanstack start", fixture: "app-start" },
	{ name: "react-router 8", fixture: "app-rr8" },
	{ name: "next.js 16", fixture: "app-next" },
];

/** The fixed load, and the loads that the saturation search tries. */
const FIXED = 50;
const SATURATION = [100, 200, 400, 800];
/**
 * How much longer the latency run at the best saturation load is than the search. Why: Node accepts
 * one connection for each turn of the event loop, and oha opens each connection at the start. At
 * saturation a turn takes about 65 ms, so at concurrency 400 the last connections start about 10 s
 * late. In a 10 s run, those first requests made 1 to 2% of the requests and set the p99 of each
 * server (about 2 s). In a 40 s run they are under 1%, and the p99 shows the server's own latency.
 */
const LATENCY_FACTOR = 4;

type Load = {
	concurrency: number;
	rps: number;
	p50Ms: number;
	p95Ms: number;
	p99Ms: number;
	/** The share of requests that failed or did not answer 200. */
	errorRate: number;
	cpuMsPerRequest: number;
	/** The most resident memory of the server's processes during the run. */
	peakRssMB: number;
};

type OhaSummary = {
	summary: { requestsPerSec: number };
	latencyPercentiles: Record<string, number | null>;
	statusCodeDistribution: Record<string, number>;
	errorDistribution: Record<string, number>;
};

/** Runs oha and resolves with its output. Why not sync: the RSS sampler runs while oha does. */
async function oha(args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile("oha", args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
			if (error == null) {
				resolve(stdout);
			} else {
				reject(new Error(`oha failed: ${error.message}`, { cause: error }));
			}
		});
	});
}

async function load(server: Served, concurrency: number, ms: number): Promise<Load> {
	let peak = rssMB(server.pid);
	const sampler = setInterval(() => {
		peak = Math.max(peak, rssMB(server.pid));
	}, 100);
	const before = cpuMs(server.pid);
	try {
		const stdout = await oha([
			"-z",
			`${String(ms)}ms`,
			"-c",
			String(concurrency),
			"--no-tui",
			"--output-format",
			"json",
			// Why: oha's own user agent is a bot to `isbot`, and a server can answer a bot another way.
			"-H",
			"user-agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
			`${server.url}/endpoints`,
		]);
		const cpu = cpuMs(server.pid) - before;
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- oha's JSON output.
		const result = JSON.parse(stdout) as OhaSummary;
		const ok = result.statusCodeDistribution["200"] ?? 0;
		let answered = 0;
		for (const count of Object.values(result.statusCodeDistribution)) {
			answered += count;
		}
		let failed = 0;
		for (const [kind, count] of Object.entries(result.errorDistribution)) {
			// Why: oha cuts the requests in flight at the deadline; those are not server errors.
			if (kind !== "aborted due to deadline") {
				failed += count;
			}
		}
		const at = (key: string): number =>
			Math.round((result.latencyPercentiles[key] ?? Number.NaN) * 1000);
		return {
			concurrency,
			rps: Math.round(result.summary.requestsPerSec),
			p50Ms: at("p50"),
			p95Ms: at("p95"),
			p99Ms: at("p99"),
			errorRate: (answered - ok + failed) / Math.max(answered + failed, 1),
			cpuMsPerRequest: Math.round((cpu / Math.max(ok, 1)) * 100) / 100,
			peakRssMB: Math.round(peak),
		};
	} finally {
		clearInterval(sampler);
	}
}

type Row = { variant: string; idleRssMB: number; fixed: Load; saturation: Load[]; best: Load };

const rows: Row[] = [];
for (const variant of variants) {
	// oxlint-disable-next-line no-await-in-loop -- the builds prerender in this process, one at a time.
	await buildFixture(variant.fixture);
}
for (const variant of variants) {
	// Why one server at a time: the servers and oha share the machine's cores.
	// oxlint-disable-next-line no-await-in-loop -- one server at a time.
	const server = await serveFixture(variant.fixture);
	try {
		// oxlint-disable-next-line no-await-in-loop -- one server at a time.
		await load(server, FIXED, 2000);
		const idleRssMB = Math.round(rssMB(server.pid));
		// oxlint-disable-next-line no-await-in-loop -- one load at a time.
		const fixed = await load(server, FIXED, seconds * 1000);
		const saturation: Load[] = [];
		for (const concurrency of SATURATION) {
			// oxlint-disable-next-line no-await-in-loop -- one load at a time.
			saturation.push(await load(server, concurrency, seconds * 1000));
		}
		let best = saturation[0] ?? fixed;
		for (const next of saturation) {
			if (next.rps > best.rps) {
				best = next;
			}
		}
		// oxlint-disable-next-line no-await-in-loop -- one load at a time.
		best = await load(server, best.concurrency, seconds * LATENCY_FACTOR * 1000);
		rows.push({ variant: variant.name, idleRssMB, fixed, saturation, best });
	} finally {
		server.close();
	}
}

function tableRow(cells: (string | number)[]): string {
	return `| ${cells.map(String).join(" | ")} |`;
}
function percent(share: number): string {
	return `${(share * 100).toFixed(2)}%`;
}
process.stdout.write(
	[
		`### Load test, \`GET /endpoints\`, one process for each server, ${String(seconds)} s for each load`,
		"",
		`At concurrency ${String(FIXED)}:`,
		"",
		tableRow([
			"Variant",
			"Requests/s",
			"p50",
			"p95",
			"p99",
			"Errors",
			"CPU per request",
			"Peak RSS",
		]),
		tableRow(["---", "---:", "---:", "---:", "---:", "---:", "---:", "---:"]),
		...rows.map(({ variant, fixed: l }) =>
			tableRow([
				variant,
				l.rps,
				`${l.p50Ms} ms`,
				`${l.p95Ms} ms`,
				`${l.p99Ms} ms`,
				percent(l.errorRate),
				`${l.cpuMsPerRequest} ms`,
				`${l.peakRssMB} MB`,
			]),
		),
		"",
		`At saturation: the concurrency of the most requests/s of ${SATURATION.join(", ")}, then a run of ${String(seconds * LATENCY_FACTOR)} s there, so that the late start of connections stays under 1% of the requests. Beside it,  1,000 ÷ its CPU ms per request. The CPU time counts each thread of the server, such as GC and libuv threads, so a server can pass that rate on one process.`,
		"",
		tableRow([
			"Variant",
			"Concurrency",
			"Requests/s",
			"1,000 ÷ CPU ms",
			"p50",
			"p95",
			"p99",
			"Errors",
			"Idle RSS",
			"Peak RSS",
		]),
		tableRow(["---", "---:", "---:", "---:", "---:", "---:", "---:", "---:", "---:", "---:"]),
		...rows.map(({ variant, idleRssMB, best: l }) =>
			tableRow([
				variant,
				l.concurrency,
				l.rps,
				Math.round(1000 / l.cpuMsPerRequest),
				`${l.p50Ms} ms`,
				`${l.p95Ms} ms`,
				`${l.p99Ms} ms`,
				percent(l.errorRate),
				`${idleRssMB} MB`,
				`${l.peakRssMB} MB`,
			]),
		),
		"",
	].join("\n"),
);
if (values.json != null) {
	writeFileSync(values.json, JSON.stringify({ seconds, rows }, null, 2));
}
