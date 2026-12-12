// Measures the server CPU per `GET /endpoints` request of the app fixture and its twins, and per
// request of one page with a PPR shell. It checks ebi's instructions per request against its own
// merge base, which the caller builds in another checkout. A control, the base with one more
// request for each 10, fails the check when the bench does not see it. Linux only: the CPU time
// comes from `/proc`, and the instructions from Valgrind. Run `pnpm run build` first.
//
//   node ./test/bench-cpu.ts [--base <checkout>] [--json <file>] [--check]
//
// `--base` is a checkout of the merge base with `pnpm run build` done. Without it, the bench shows
// the framework table and does not run the check.
import { execFile } from "node:child_process";
import { cpSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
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
		json: { type: "string" },
		check: { type: "boolean", default: false },
	},
});

const variants = [
	{ name: "ebi", fixture: "app" },
	{ name: "react-router 8", fixture: "app-rr8" },
	{ name: "tanstack start", fixture: "app-start" },
	{ name: "next.js 16", fixture: "app-next" },
	// The same apps behind `@ngrok/app-server`, as production serves them. See `test/bench.ts`.
	{ name: "ebi on app-server", fixture: "app-app-server", appServer: true },
	{ name: "react-router 8 on app-server", fixture: "app-rr8-app-server", appServer: true },
	{ name: "tanstack start on app-server", fixture: "app-start-app-server", appServer: true },
	// A server page with a PPR shell: each request resumes the built shell's HTML (#260). It is not
	// in a comparison, because no other variant renders this page.
	{
		name: "ebi PPR shell on app-server (`/tagged`)",
		fixture: "layouts-app-server",
		path: "/tagged",
		appServer: true,
	},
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

/** Sends `GET url` with `CONCURRENCY` clients for `ms`, and returns each latency. */
async function hammer(url: string, ms: number): Promise<number[]> {
	const end = performance.now() + ms;
	const latencies: number[] = [];
	await Promise.all(
		Array.from({ length: CONCURRENCY }, async () => {
			while (performance.now() < end) {
				const start = performance.now();
				// oxlint-disable-next-line no-await-in-loop -- each client sends its next request when the last one ends.
				// Why the user agent: Node's own, `node`, is a bot to `isbot`.
				const response = await fetch(url, {
					headers: { "user-agent": SERVER_USER_AGENT },
				});
				// oxlint-disable-next-line no-await-in-loop -- the time includes the whole body.
				await response.arrayBuffer();
				if (response.status !== 200) {
					throw new Error(`${url} sent ${String(response.status)}`);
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
		latencies,
		elapsed,
	};
}

/**
 * The control renders one more request after each `EXTRA_EVERY` requests: 10% more renders. It
 * reads about 1.07 of the base.
 */
const EXTRA_EVERY = 10;
/**
 * The request counts of the two counted runs of each build. The difference of the two counts over
 * the difference of the requests gives one request's instructions, with no start-up or warm-up.
 */
const REQUESTS = [200, 1200] as const;
/** How many times to count each build. */
const REPEATS = 2;
/**
 * The requests in flight in the count under load. Why 10: the requests then share the heap as on a
 * served page, and the count sees what moves to V8's old space (#250). Do not gate on it. React's
 * `setTimeout(0)` flush fires by the clock, so the count lands on one of about 3 levels of garbage
 * collection at random. Two checkouts of the same code read 3.594M to 3.733M per request, and CI
 * read the same code at 1.02 of itself two times. It still shows a large regression.
 */
const UNDER_LOAD_IN_FLIGHT = 10;

const countScript = new URL("count-requests.ts", import.meta.url).pathname;

/** A count of a run of `test/count-requests.ts` under Valgrind, or why the run failed. */
type Count = { instructions: number } | { error: string };

/** Counts the instructions of a run of `test/count-requests.ts` under Valgrind. */
async function instructions(
	root: string,
	{ requests, extraEvery, inFlight }: { requests: number; extraEvery: number; inFlight: number },
): Promise<Count> {
	return new Promise((resolve) => {
		execFile(
			"valgrind",
			[
				"--tool=callgrind",
				"--cache-sim=no",
				"--branch-sim=no",
				"--callgrind-out-file=/dev/null",
				// Why: V8 writes machine code into memory that is not a file, and runs it.
				"--smc-check=all-non-file",
				process.execPath,
				// Why: V8 then runs its compilers and its garbage collector on the main thread, at points
				// that do not depend on time. Without it, 4 counts of one build were 3.6% apart.
				"--predictable",
				// Why: V8 sizes its incremental marking steps by the time since the last step, and its
				// memory reducer starts on a timer. Under Valgrind, the time moves with the load on the
				// runner, so 6 counts of one build were up to 12.3M instructions apart. With these
				// flags, they were 0.8M apart. Each collection still counts: marking runs in one pass.
				"--predictable-gc-schedule",
				"--no-incremental-marking",
				// Why: `test/count-requests.ts` starts and ends its window with a full collection.
				"--expose-gc",
				countScript,
				root,
				String(requests),
				String(extraEvery),
				String(inFlight),
			],
			{
				env: { ...process.env, NODE_ENV: "production" },
				maxBuffer: 16 * 1024 * 1024,
			},
			(error, _stdout, stderr) => {
				const collected = /Collected : (?<count>\d+)/u.exec(stderr)?.groups?.count;
				resolve(
					error == null && collected != null
						? { instructions: Number(collected) }
						: {
								error: `${root} ${String(requests)}: ${error?.message ?? ""}\n${stderr.slice(-2000)}`,
							},
				);
			},
		);
	});
}

/** Runs the tasks with at most `limit` at once, and resolves with their results in order. */
async function pooled<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
	const results: T[] = [];
	let next = 0;
	await Promise.all(
		Array.from({ length: limit }, async () => {
			while (next < tasks.length) {
				const index = next;
				next += 1;
				const task = tasks[index];
				if (task != null) {
					// oxlint-disable-next-line no-await-in-loop -- each worker runs one task at a time.
					results[index] = await task();
				}
			}
		}),
	);
	return results;
}

type Counts = {
	/** ebi's instructions for one request, for each repeat. */
	head: number[];
	/** The merge base's instructions for one request, for each repeat. */
	base: number[];
	/** The control's instructions for one counted request, which renders 1.1 requests. */
	control: number[];
	/** Why each failed run failed. */
	errors: string[];
};

/**
 * Builds the merge base's app fixture from this checkout's fixture source, so a change to the
 * fixture cannot move the count of one side only. `false` when the base cannot build it, such as
 * when the fixture uses an API that the base does not have.
 */
async function buildBaseFixture(base: string): Promise<boolean> {
	const from = join(import.meta.dirname, "fixtures", "app");
	const to = join(base, "test", "fixtures", "app");
	for (const entry of readdirSync(to)) {
		if (entry !== "node_modules") {
			rmSync(join(to, entry), { recursive: true, force: true });
		}
	}
	cpSync(from, to, {
		recursive: true,
		filter: (source) => !/[/\\](?:node_modules|build)(?:[/\\]|$)/u.test(source.slice(from.length)),
	});
	// Why the base's own harness: it builds with the base's package and its Vite config.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the merge base's own harness.
	const baseHarness = (await import(pathToFileURL(join(base, "test", "harness.ts")).href)) as {
		buildFixture: typeof buildFixture;
	};
	try {
		await baseHarness.buildFixture("app");
		return true;
	} catch (error) {
		process.stderr.write(`The merge base cannot build this fixture: ${String(error)}\n`);
		return false;
	}
}

/**
 * Counts the instructions of one request of ebi, its merge base, and the control: the merge base
 * with one more request for each `EXTRA_EVERY`, with `inFlight` requests at a time. Why the base
 * for the control: it shows what a regression reads against the same base, whether ebi got faster or
 * slower. Why instructions, not CPU time: with the same code, CPU time against the merge base on
 * the same runner read 0.942 to 1.038 in 13 CI runs of 24 processes each, and a planted 10% read
 * 1.026 to 1.143. The noise came with the runner, so more processes did not remove it. Valgrind runs
 * each process on one thread at a time, so the runs can share the cores.
 */
async function countInstructions(
	base: string,
	{ inFlight, repeats }: { inFlight: number; repeats: number },
): Promise<Counts> {
	const head = join(import.meta.dirname, "..");
	const runs = [
		{ root: head, extraEvery: 0 },
		{ root: base, extraEvery: 0 },
		{ root: base, extraEvery: EXTRA_EVERY },
	];
	const tasks = Array.from({ length: repeats }, () =>
		runs.flatMap(({ root, extraEvery }) =>
			REQUESTS.map(
				(requests) => async () => instructions(root, { requests, extraEvery, inFlight }),
			),
		),
	).flat();
	const counted = await pooled(tasks, availableParallelism());
	const errors = counted.flatMap((count) => ("error" in count ? [count.error] : []));
	const perRequest = (run: number): number[] =>
		Array.from({ length: repeats }, (_, repeat) => {
			const first = (repeat * runs.length + run) * REQUESTS.length;
			const [few, many] = counted
				.slice(first, first + 2)
				.map((count) => ("instructions" in count ? count.instructions : Number.NaN));
			const delta = ((many ?? Number.NaN) - (few ?? Number.NaN)) / (REQUESTS[1] - REQUESTS[0]);
			// Why: a count that did not grow with the requests is not a measure, and must not pass.
			return delta > 0 ? delta : Number.NaN;
		});
	return { head: perRequest(0), base: perRequest(1), control: perRequest(2), errors };
}

/** The mean. `NaN` when a value is not a number, so a failed count fails the check. */
function mean(numbers: number[]): number {
	return numbers.reduce((total, number) => total + number, 0) / numbers.length;
}

type ServerCpu = {
	rows: Throughput[];
	/** The other variant with the least CPU per request, or `undefined` when a sample failed. */
	reference: string | undefined;
	/** ebi's CPU per request over the reference's. `NaN` when a sample failed. */
	vsBest: number;
	/** The same for the variants on app-server. */
	appServer: { reference: string | undefined; vsBest: number };
};

/** Measures the server CPU time per request of each variant, for the table. */
async function serverCpu(): Promise<ServerCpu> {
	const frameworks = await loadInTurn(
		variants.map((variant) => async () => {
			const served = await serveFixture(variant.fixture);
			return { ...served, url: `${served.url}${variant.path ?? "/endpoints"}` };
		}),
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
	// Why in groups: app-server's own work, such as compression, is in each request of its rows.
	const group = (onAppServer: boolean): { reference: string | undefined; vsBest: number } => {
		const members = variants.flatMap((variant, index) =>
			(variant.appServer ?? false) === onAppServer && variant.path == null ? [index] : [],
		);
		const [ebi = -1, ...others] = members;
		const costs = others.map((index) => frameworks.cost[index] ?? Number.NaN);
		const reference = costs.every((cost) => Number.isFinite(cost))
			? (others[costs.indexOf(Math.min(...costs))] ?? -1)
			: -1;
		return {
			reference: variants[reference]?.name,
			vsBest: (frameworks.cost[ebi] ?? Number.NaN) / (frameworks.cost[reference] ?? Number.NaN),
		};
	};
	return { rows, ...group(false), appServer: group(true) };
}

function tableRow(cells: string[]): string {
	return `| ${cells.join(" | ")} |`;
}

if (values.check && values.base == null) {
	throw new Error("`--check` needs `--base`: the check compares ebi with its merge base.");
}
for (const variant of variants) {
	// oxlint-disable-next-line no-await-in-loop -- the builds prerender in this process, one at a time.
	await buildFixture(variant.fixture);
}
// Why the count first: the CPU table pins this process to the load's cores, and the count's
// Valgrind processes would then share fewer cores.
const rebaseline = values.base != null && !(await buildBaseFixture(values.base));
const counts =
	values.base == null || rebaseline
		? undefined
		: await countInstructions(values.base, { inFlight: 1, repeats: REPEATS });
const loaded =
	values.base == null || rebaseline
		? undefined
		: await countInstructions(values.base, { inFlight: UNDER_LOAD_IN_FLIGHT, repeats: 1 });
const underLoad =
	loaded == null
		? undefined
		: {
				counts: loaded,
				vsBase: mean(loaded.head) / mean(loaded.base),
				controlVsBase: mean(loaded.control) / mean(loaded.base),
			};
const cpu = await serverCpu();
const vsBase = counts == null ? Number.NaN : mean(counts.head) / mean(counts.base);
const controlVsBase = counts == null ? Number.NaN : mean(counts.control) / mean(counts.base);
// Why `!(… <= …)`: a ratio that is not a number comes from a failed count, and it must not pass.
const cpuMiss = counts != null && !(vsBase <= serverCpuVsBase);
/** The control fails the check when its planted cost would pass the budget against the base. */
const controlMiss = counts != null && !(controlVsBase > serverCpuVsBase);
for (const error of counts?.errors ?? []) {
	process.stderr.write(`A count failed: ${error}\n`);
}
for (const error of loaded?.errors ?? []) {
	process.stderr.write(`A count under load failed (it only reports): ${error}\n`);
}
/** The line of the report about the check. */
function checkLine(): string {
	if (rebaseline) {
		return "⚠️ The merge base cannot build this branch's app fixture, so the server CPU check did not run. This branch sets a new baseline.";
	}
	if (counts == null) {
		return "No merge base (`--base`), so the server CPU check did not run.";
	}
	return `ebi runs ${vsBase.toFixed(4)}× the instructions per request of its merge base (millions per request, each count: ebi ${millions(counts.head)}; base ${millions(counts.base)}). The budget is ${String(serverCpuVsBase)}×${cpuMiss ? " ❌" : ""}. A control, the merge base with one more request for each ${String(EXTRA_EVERY)} (${millions(counts.control)}), reads ${controlVsBase.toFixed(4)}× of the merge base; it must read over the budget${controlMiss ? " ❌" : ""}.`;
}
/** The line of the report about the count under load. It does not fail the check. */
function underLoadLine({
	counts: loadCounts,
	vsBase: ratio,
	controlVsBase: control,
}: NonNullable<typeof underLoad>): string {
	return `With ${String(UNDER_LOAD_IN_FLIGHT)} requests in flight and the API's wait, ebi runs ${ratio.toFixed(4)}× the instructions per request of its merge base (ebi ${millions(loadCounts.head)}; base ${millions(loadCounts.base)}; control ${control.toFixed(4)}×). Report-only: React's \`setTimeout(0)\` flush makes it land on one of about 3 GC levels at random, so the same code can read up to 4% apart.`;
}
function millions(numbers: number[]): string {
	return numbers.map((number) => (number / 1e6).toFixed(3)).join(", ");
}
process.stdout.write(
	[
		`### Server CPU per request at concurrency ${String(CONCURRENCY)}`,
		"",
		"Each row loads `GET /endpoints` of the app fixture, unless its name gives another path. Each server runs in its own process. The app fixture's API waits 50 ms for the list, so no `/endpoints` server passes about 1,000 requests/s, and `/tagged`'s query waits 20 ms; the CPU time per request shows the cost of a render. The CPU time differs by the runner's CPU model, and so does the ratio of two frameworks. Node's `fetch` asks for gzip, so app-server compresses these answers with gzip, not with the brotli that a browser gets. The PPR shell row loads `/tagged` of the layouts fixture: a prerendered server page whose query misses its budget, so each request resumes the shell's HTML. It has no budget yet.",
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
		...[cpu, cpu.appServer].map(
			({ reference, vsBest }, index) =>
				`${index === 0 ? "ebi" : "ebi on app-server"} uses ${vsBest.toFixed(2)}× the server CPU per request of ${reference ?? "the best other variant (a sample failed)"}.`,
		),
		"",
		checkLine(),
		"",
		...(underLoad == null ? [] : [underLoadLine(underLoad), ""]),
	].join("\n"),
);
if (values.json != null) {
	writeFileSync(
		values.json,
		JSON.stringify({ ...cpu, counts, vsBase, controlVsBase, underLoad }, null, 2),
	);
}
if (values.check && (cpuMiss || controlMiss)) {
	process.exitCode = 1;
}
