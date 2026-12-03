// Runs the microbenchmarks of the hot paths: each `test/micro/*.bench.ts` file. Prints a table of
// nanoseconds per operation. With `--check`, fails when a case costs more than its budget.
//
// Why a budget is a ratio to a control: a CI runner can be 2x slower than a laptop, and its speed
// changes from run to run. The control is plain CPU work, measured in the same process, so the
// ratio of a case to the control stays about the same on each machine.

import { readdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

/**
 * One hot-path operation. `budget` is the most that it may cost, in units of the control. A `run`
 * that returns a promise, such as a stream render, is measured to the promise's end.
 */
export type MicroCase = { name: string; run: () => unknown; budget: number };

const { values } = parseArgs({ options: { check: { type: "boolean", default: false } } });

/** Why: a result that no code reads lets the engine drop the work. Each result goes here. */
let sink: unknown;

/** Plain CPU work of a known size: a sum of 64 character codes. */
const text = "x".repeat(64);
function control(): number {
	let sum = 0;
	for (let index = 0; index < text.length; index++) {
		sum += text.codePointAt(index) ?? 0;
	}
	return sum;
}

/** Runs `calls` calls. Why two loops: a sync case must not pay for an `await` on each call. */
async function batch({
	run,
	calls,
	isAsync,
}: {
	run: () => unknown;
	calls: number;
	isAsync: boolean;
}): Promise<void> {
	if (isAsync) {
		for (let index = 0; index < calls; index++) {
			// oxlint-disable-next-line no-await-in-loop -- each call ends before the next starts, as a request does.
			sink = await run();
		}
		return;
	}
	for (let index = 0; index < calls; index++) {
		sink = run();
	}
}

/** The median of 7 batches, in nanoseconds per call. Each batch runs for at least 20 ms. */
async function measure(run: () => unknown): Promise<number> {
	const isAsync = run() instanceof Promise;
	let calls = 1;
	for (;;) {
		const start = performance.now();
		// oxlint-disable-next-line no-await-in-loop -- the batches must not overlap.
		await batch({ run, calls, isAsync });
		if (performance.now() - start >= 20) {
			break;
		}
		calls *= 2;
	}
	const samples: number[] = [];
	for (let index = 0; index < 7; index++) {
		const start = performance.now();
		// oxlint-disable-next-line no-await-in-loop -- the batches must not overlap.
		await batch({ run, calls, isAsync });
		samples.push(((performance.now() - start) * 1e6) / calls);
	}
	// Why: a case reads `sink` here, so the engine cannot drop the work, and a case that returns an error fails.
	if (sink instanceof Error) {
		throw sink;
	}
	samples.sort((a, b) => a - b);
	return samples[3] ?? Number.NaN;
}

const directory = import.meta.dirname;
const files = readdirSync(directory)
	.filter((file) => file.endsWith(".bench.ts"))
	.toSorted();
const rows: string[] = ["| case | ns/op | × control | budget |", "| --- | ---: | ---: | ---: |"];
const over: string[] = [];
const unit = await measure(control);
for (const file of files) {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each bench file exports `cases`, by the convention of this directory.
	const { cases } = (await import(path.join(directory, file))) as { cases: MicroCase[] };
	for (const item of cases) {
		// oxlint-disable-next-line no-await-in-loop -- one case at a time, so the cases share no CPU.
		const ns = await measure(item.run);
		const ratio = ns / unit;
		rows.push(`| ${item.name} | ${ns.toFixed(1)} | ${ratio.toFixed(2)} | ${item.budget} |`);
		if (ratio > item.budget) {
			over.push(`${item.name}: ${ratio.toFixed(2)} × control, budget ${item.budget}`);
		}
	}
}
// oxlint-disable-next-line no-console -- the table is the output of this script.
console.log([`Control: ${unit.toFixed(1)} ns/op`, "", ...rows].join("\n"));
if (values.check && over.length > 0) {
	// oxlint-disable-next-line no-console -- the failure reason.
	console.error(`Over budget:\n${over.join("\n")}`);
	process.exitCode = 1;
}
