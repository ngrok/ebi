// TEMPORARY experiment for the server CPU gate. Not for merge.
//
//   node test/cpu-probe.ts [--methods free,pinned] [--repeats 3] [--json out.json]
//
// Measures the CPU per request of ebi, ebi with a planted cost, Start, and RR8 as the bench's
// throughput run does, with each method, and prints each ratio to Start.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";

import { buildFixture, serveFixture } from "./harness.ts";
import type { Served } from "./harness.ts";

const { values } = parseArgs({
	options: {
		methods: { type: "string", default: "cur,long,pinned" },
		repeats: { type: "string", default: "3" },
		processes: { type: "string", default: "3" },
		rounds: { type: "string", default: "3" },
		roundMs: { type: "string", default: "1000" },
		build: { type: "boolean", default: true },
		json: { type: "string" },
	},
	allowNegative: true,
});

const sh = (cmd: string, args: string[]): string => {
	try {
		return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	} catch (error) {
		return `ERR ${(error as Error).message.split("\n")[0]}`;
	}
};

const info = {
	nproc: availableParallelism(),
	model: /model name\s*:\s*(.*)/u.exec(readFileSync("/proc/cpuinfo", "utf8"))?.[1],
	siblings: readdirSync("/sys/devices/system/cpu")
		.filter((d) => /^cpu\d+$/u.test(d))
		.map(
			(d) =>
				`${d}:${readFileSync(`/sys/devices/system/cpu/${d}/topology/thread_siblings_list`, "utf8").trim()}`,
		)
		.join(" "),
	paranoid: sh("cat", ["/proc/sys/kernel/perf_event_paranoid"]),
	perf: sh("perf", ["stat", "-x,", "-e", "instructions:u,cycles:u", "true"]),
};
process.stderr.write(`${JSON.stringify(info, null, 1)}\n`);

const variants = [
	{ name: "ebi", fixture: "app", plant: 0 },
	{ name: "ebi+plant", fixture: "app", plant: 1 },
	{ name: "start", fixture: "app-start", plant: 0 },
	{ name: "rr8", fixture: "app-rr8", plant: 0 },
	{ name: "ebi-b", fixture: "app", plant: 0 },
];
if (values.build) {
	for (const fixture of new Set(variants.map((v) => v.fixture))) {
		await buildFixture(fixture);
	}
}

function tree(pid: number): number[] {
	const children = readdirSync(`/proc/${String(pid)}/task`).flatMap((task) =>
		readFileSync(`/proc/${String(pid)}/task/${task}/children`, "utf8")
			.split(" ")
			.filter(Boolean)
			.map(Number),
	);
	return [pid, ...children.flatMap((child) => tree(child))];
}

/** Run and wait time in ns of every thread of a process tree, from schedstat. */
function sched(pid: number): { run: number; wait: number; main: number } {
	let run = 0;
	let wait = 0;
	let main = 0;
	for (const id of tree(pid)) {
		for (const task of readdirSync(`/proc/${String(id)}/task`)) {
			try {
				const [r = 0, w = 0] = readFileSync(`/proc/${String(id)}/task/${task}/schedstat`, "utf8")
					.split(" ")
					.map(Number);
				run += r;
				wait += w;
				if (task === String(id)) main += r;
			} catch {
				// thread ended
			}
		}
	}
	return { run, wait, main };
}

const UA =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
async function hammer(url: string, ms: number, concurrency = 50): Promise<number> {
	const end = performance.now() + ms;
	let count = 0;
	await Promise.all(
		Array.from({ length: concurrency }, async () => {
			while (performance.now() < end) {
				const response = await fetch(`${url}/endpoints`, { headers: { "user-agent": UA } });
				await response.arrayBuffer();
				if (response.status !== 200) throw new Error(String(response.status));
				count += 1;
			}
		}),
	);
	return count;
}

const plantUrl = new URL("cpu-plant.ts", import.meta.url).href;
const noMrUrl = new URL("cpu-nomr.ts", import.meta.url).href;
let noMr = false;
async function serve(variant: (typeof variants)[number]): Promise<Served> {
	const before = process.env.NODE_OPTIONS;
	if (noMr) process.env.NODE_OPTIONS = `${before ?? ""} --import ${noMrUrl}`;
	if (variant.plant > 0) {
		process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --import ${plantUrl}`;
		process.env.EBI_CPU_PLANT_US = String(plantUs);
	}
	try {
		return await serveFixture(variant.fixture);
	} finally {
		if (before == null) delete process.env.NODE_OPTIONS;
		else process.env.NODE_OPTIONS = before;
	}
}

const perfOk = !info.perf.startsWith("ERR");
import { spawn } from "node:child_process";
async function withInstructions<T>(pid: number, body: () => Promise<T>): Promise<[T, number]> {
	if (!perfOk) return [await body(), Number.NaN];
	const child = spawn("perf", ["stat", "-x,", "-e", "instructions:u", "-p", tree(pid).join(",")], {
		stdio: ["ignore", "ignore", "pipe"],
	});
	let err = "";
	child.stderr.setEncoding("utf8");
	child.stderr.on("data", (c: string) => (err += c));
	await new Promise((r) => setTimeout(r, 50));
	const result = await body();
	const done = new Promise((r) => child.once("exit", r));
	child.kill("SIGINT");
	await done;
	const line = err.split("\n").find((l) => l.includes("instructions"));
	return [result, Number(line?.split(",")[0])];
}
/** 10% of ebi's CPU per request on this runner, from a calibration window. */
let plantUs = 0;
{
	const s = await serveFixture("app");
	try {
		await hammer(s.url, 3000);
		const a = sched(s.pid).run;
		const n = await hammer(s.url, 3000);
		plantUs = ((sched(s.pid).run - a) / n / 1000) * 0.1;
	} finally {
		s.close();
	}
	process.stderr.write(`plant ${plantUs.toFixed(1)} us\n`);
}
const cpus = info.nproc;
// Keep cpu0's sibling idle, give the client the rest.
const sib = readFileSync("/sys/devices/system/cpu/cpu0/topology/thread_siblings_list", "utf8")
	.trim()
	.split(/[,-]/u)
	.map(Number);
const clientCpus = Array.from({ length: cpus }, (_, i) => i)
	.filter((i) => !sib.includes(i))
	.join(",");

function pin(pid: number, list: string): void {
	for (const id of tree(pid)) {
		sh("taskset", ["-a", "-cp", list, String(id)]);
	}
}

/** Waits until the server's CPU stops: under 2 ms of CPU in 100 ms, up to 5 s. Returns the wait. */
async function settle(pid: number): Promise<number> {
	const start = performance.now();
	let last = sched(pid).run;
	while (performance.now() - start < 5000) {
		await new Promise((r) => setTimeout(r, 100));
		const now = sched(pid).run;
		if (now - last < 2e6) break;
		last = now;
	}
	return Math.round(performance.now() - start);
}

type Result = { method: string; ratios: Record<string, number[]>; pooled: Record<string, number>; waitShare: Record<string, number> };

const configs: Record<string, { warm: number; round: number; rewarm: number }> = {
	cur: { warm: 1000, round: 1000, rewarm: 250 },
	long: { warm: 4000, round: 2000, rewarm: 250 },
	pinned: { warm: 4000, round: 2000, rewarm: 250 },
	pinned1: { warm: 4000, round: 1000, rewarm: 250 },
	quiet: { warm: 4000, round: 2000, rewarm: 250 },
	quietnomr: { warm: 4000, round: 2000, rewarm: 250 },
};
async function measure(method: string): Promise<Result> {
	const P = Number(values.processes);
	const R = Number(values.rounds);
	const cfg = configs[method] ?? configs.cur!;
	const ROUND = cfg.round;
	const mainRun = variants.map(() => [] as number[]);
	const insRun = variants.map(() => [] as number[]);
	const settleMs: number[] = [];
	const run = variants.map(() => [] as number[][]);
	const wait = variants.map(() => [] as number[]);
	const counts = variants.map(() => [] as number[][]);
	const pinned = method.startsWith("pinned") || method.startsWith("quiet");
	const quiet = method.startsWith("quiet");
	noMr = method === "quietnomr";
	if (pinned) pin(process.pid, clientCpus);
	else pin(process.pid, Array.from({ length: cpus }, (_, i) => i).join(","));
	for (let p = 0; p < P; p += 1) {
		const servers: Served[] = [];
		for (const v of variants) servers.push(await serve(v));
		try {
			if (pinned) {
				for (const s of servers) pin(s.pid, sib.join(","));
			}
			for (const s of servers) await hammer(s.url, cfg.warm);
			for (const i of variants.keys()) {
				run[i]?.push([]);
				counts[i]?.push([]);
			}
			for (let r = 0; r < R; r += 1) {
				const order = [...variants.keys()];
				if ((p * R + r) % 2 === 1) order.reverse();
				for (const i of order) {
					const s = servers[i]!;
					await hammer(s.url, cfg.rewarm);
					const a = sched(s.pid);
					const [n, ins] = await withInstructions(s.pid, async () => hammer(s.url, ROUND));
					if (quiet) settleMs.push(await settle(s.pid));
					const b = sched(s.pid);
					insRun[i]?.push(ins);
					run[i]?.at(-1)?.push(b.run - a.run);
					mainRun[i]?.push(b.main - a.main);
					wait[i]?.push((b.wait - a.wait) / Math.max(b.run - a.run, 1));
					counts[i]?.at(-1)?.push(n);
				}
			}
		} finally {
			for (const s of servers) s.close();
		}
		await new Promise((r) => setTimeout(r, 300));
	}
	const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
	const cost = (i: number, ps: number[]): number =>
		sum(ps.flatMap((p) => run[i]?.[p] ?? [])) / sum(ps.flatMap((p) => counts[i]?.[p] ?? []));
	const ref = 0;
	const ratios: Record<string, number[]> = {};
	const pooled: Record<string, number> = {};
	const waitShare: Record<string, number> = {};
	const all = Array.from({ length: P }, (_, p) => p);
	for (const [i, v] of variants.entries()) {
		ratios[v.name] = all.map((p) => Math.round((cost(i, [p]) / cost(ref, [p])) * 1000) / 1000);
		pooled[v.name] = Math.round((cost(i, all) / cost(ref, all)) * 1000) / 1000;
		pooled[`${v.name}_us`] = Math.round(cost(i, all) / 1000);
		pooled[`${v.name}_main`] = Math.round((sum(mainRun[i] ?? []) / sum(mainRun[ref] ?? []) / (sum(all.flatMap((p) => counts[i]?.[p] ?? [])) / sum(all.flatMap((p) => counts[ref]?.[p] ?? [])))) * 1000) / 1000;
		const reqs = (j: number): number => sum(all.flatMap((p) => counts[j]?.[p] ?? []));
		pooled[`${v.name}_ins`] = Math.round((sum(insRun[i] ?? []) / reqs(i) / (sum(insRun[ref] ?? []) / reqs(ref))) * 1000) / 1000;
		pooled[`${v.name}_kins`] = Math.round(sum(insRun[i] ?? []) / reqs(i) / 1000);
		waitShare[v.name] = Math.round(sum(wait[i] ?? []) / (wait[i]?.length ?? 1) * 1000) / 1000;
	}
	pooled.settleMsMax = Math.max(0, ...settleMs);
	pooled.settleMsMedian = settleMs.toSorted((a, b) => a - b)[Math.floor(settleMs.length / 2)] ?? 0;
	return { method, ratios, pooled, waitShare };
}

const results: Result[] = [];
for (let k = 0; k < Number(values.repeats); k += 1) {
	for (const method of values.methods.split(",")) {
		const result = await measure(method);
		results.push(result);
		process.stdout.write(`${JSON.stringify(result)}\n`);
	}
}
if (values.json != null) writeFileSync(values.json, JSON.stringify({ info, plantUs, results }, null, 1));
