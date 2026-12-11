// Measures the server CPU per `GET /endpoints` request of the app fixture and its twins, and checks
// ebi against its own merge base, which the caller builds in another checkout. A control process
// gets a planted cost of 10% of ebi's CPU per request, and the check fails when the bench does not
// see it. Linux only: the CPU time comes from `/proc`. Run `pnpm run build` first.
//
//   node ./test/bench-cpu.ts [--base <checkout>] [--processes 24] [--json <file>] [--check]
//
// `--base` is a checkout of the merge base with `pnpm run build` done. Without it, the bench shows
// the framework table and does not run the check.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { serverCpuVsBase } from "./bench-budgets.ts";
import { buildFixture, cpuMs, pinToCpus, serveFixture, splitCores } from "./harness.ts";
import type { Served } from "./harness.ts";

const { values } = parseArgs({
	options: {
		base: { type: "string" },
		processes: { type: "string", default: "24" },
		json: { type: "string" },
		check: { type: "boolean", default: false },
	},
});

const variants = [
	{ name: "ebi", fixture: "app" },
	{ name: "react-router 8", fixture: "app-rr8" },
	{ name: "tanstack start", fixture: "app-start" },
	{ name: "next.js 16", fixture: "app-next" },
];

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
			// Why each start and both directions: a server's place in the cycle moved its ratio by up to
			// 7%, so each server takes each place equally often over `2 × serve.length` processes.
			const start = Math.floor(run / 2) % serve.length;
			const cycle = [...serve.keys()].map((index) => (index + start) % serve.length);
			const order = run % 2 === 0 ? cycle : cycle.toReversed();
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
	/** The median over the processes of ebi's CPU per request over its merge base's. `NaN` with no base. */
	vsBase: number;
	/** The same ratio in each process, to show the spread. */
	vsBaseRuns: number[];
	/** The median over the processes of the planted control's CPU per request over ebi's. */
	controlVsEbi: number;
	/** The same over the merge base's: what a regression of `PLANTED_SHARE` reads in the check. */
	controlVsBase: number;
	plantedUs: number;
};

/**
 * Measures the server CPU per request of each variant, and of ebi at its merge base and with a
 * planted cost, in `processes` processes of each. `base` is a built checkout of the merge base.
 *
 * Why the median of the processes: one process of the same build read from 0.81 to 1.19 of another,
 * by the heap and code layout that it got, and one such process moved the pooled ratio by 5%. Why
 * 24 processes: with 12, unchanged code read 0.933 to 1.017 of its base in 13 CI runs, and a
 * planted 10% read 1.036 to 1.113, so the two came within 2%. Twice the processes halve the
 * variance of the median.
 */
async function serverCpu(base: string | undefined, processes: number): Promise<ServerCpu> {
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
			controlVsBase: Number.NaN,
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
		// TEMPORARY A/A probe: `aa` serves ebi in place of the control; `ba` starts the base first.
		process.env.EBI_CPU_PROBE === "aa"
			? [
					async () => serveFixture("app"),
					async () => baseHarness.serveFixture("app"),
					async () => serveFixture("app"),
				]
			: process.env.EBI_CPU_PROBE === "ba"
				? [async () => baseHarness.serveFixture("app"), async () => serveFixture("app"), planted]
				: [async () => serveFixture("app"), async () => baseHarness.serveFixture("app"), planted],
		{ processes, turns: 2, windowMs: 1000 },
	);
	const [head = [], atBase = [], control = []] = ebi.costs;
	const vsBaseRuns = head.map((cost, run) => cost / (atBase[run] ?? Number.NaN));
	return {
		rows,
		reference: variants[reference]?.name,
		vsBest,
		vsBase: median(vsBaseRuns),
		vsBaseRuns,
		controlVsEbi: median(control.map((cost, run) => cost / (head[run] ?? Number.NaN))),
		controlVsBase: median(control.map((cost, run) => cost / (atBase[run] ?? Number.NaN))),
		plantedUs,
	};
}

/** The median, or `NaN` when a value is not a number, so a failed sample fails the check. */
function median(numbers: number[]): number {
	if (numbers.length === 0 || numbers.some((number) => Number.isNaN(number))) {
		return Number.NaN;
	}
	const sorted = numbers.toSorted((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1
		? (sorted[middle] ?? Number.NaN)
		: ((sorted[middle - 1] ?? Number.NaN) + (sorted[middle] ?? Number.NaN)) / 2;
}

function tableRow(cells: string[]): string {
	return `| ${cells.join(" | ")} |`;
}

for (const variant of variants) {
	// oxlint-disable-next-line no-await-in-loop -- the builds prerender in this process, one at a time.
	await buildFixture(variant.fixture);
}
const cpu = await serverCpu(values.base, Number(values.processes));
// Why `!(… <= …)`: a ratio that is not a number comes from a failed sample, and it must not pass.
const cpuMiss = values.base != null && !(cpu.vsBase <= serverCpuVsBase);
/** The control fails the check when its planted cost would pass the budget against the base. */
const controlMiss = values.base != null && !(cpu.controlVsBase > serverCpuVsBase);
process.stdout.write(
	[
		`### Server CPU, \`GET /endpoints\` at concurrency ${String(CONCURRENCY)}`,
		"",
		"Each server runs in its own process. The fixture API waits 50 ms for the list, so no server passes about 1,000 requests/s; the CPU time per request shows the cost of a render. The CPU time differs by the runner's CPU model, and so does the ratio of two frameworks.",
		"",
		tableRow(["Variant", "Requests/s", "p50", "p99", "Server CPU per request"]),
		tableRow(["---", "---:", "---:", "---:", "---:"]),
		...cpu.rows.map((row) =>
			tableRow([
				row.variant,
				String(row.rps),
				`${String(row.p50Ms)} ms`,
				`${String(row.p99Ms)} ms`,
				`${String(row.cpuMsPerRequest)} ms`,
			]),
		),
		"",
		`ebi uses ${cpu.vsBest.toFixed(2)}× the server CPU per request of ${cpu.reference ?? "the best other variant (a sample failed)"}.`,
		"",
		values.base == null
			? "No merge base (`--base`), so the server CPU check did not run."
			: `ebi uses ${cpu.vsBase.toFixed(3)}× the server CPU per request of its merge base, the median of ${values.processes} processes (each: ${cpu.vsBaseRuns.map((ratio) => ratio.toFixed(2)).join(", ")}). The budget is ${String(serverCpuVsBase)}×${cpuMiss ? " ❌" : ""}. A control with a planted cost of ${cpu.plantedUs.toFixed(0)} µs per request (${String(PLANTED_SHARE * 100)}%) reads ${cpu.controlVsBase.toFixed(3)}× of the merge base (${cpu.controlVsEbi.toFixed(3)}× of ebi); it must read over the budget${controlMiss ? " ❌" : ""}.`,
		"",
	].join("\n"),
);
if (values.json != null) {
	writeFileSync(values.json, JSON.stringify(cpu, null, 2));
}
if (values.check && (cpuMiss || controlMiss)) {
	process.exitCode = 1;
}
