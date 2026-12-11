// Preloaded into the control server of `test/bench.ts`: it does about `EBI_PLANTED_CPU_US` of work
// on each request to the process's HTTP servers. The bench must report this cost, or its server CPU
// check is blind. Why a fixed amount of work: a spin for a wall time spends less CPU when the
// server's own threads interrupt it, and Node reads the thread's CPU time in steps of a few ms.
import { subscribe } from "node:diagnostics_channel";

const plantedUs = Number(process.env.EBI_PLANTED_CPU_US ?? 0);

let sink = 0;
function work(steps: number): void {
	for (let step = 0; step < steps; step += 1) {
		sink = (sink * 31 + step) % 1_000_003;
	}
}

/** Steps per µs, from the fastest of 20 timed runs at start, when nothing else runs. */
const CALIBRATION_STEPS = 200_000;
let fastestMs = Number.POSITIVE_INFINITY;
for (let run = 0; run < 20; run += 1) {
	const started = performance.now();
	work(CALIBRATION_STEPS);
	fastestMs = Math.min(fastestMs, performance.now() - started);
}
const steps = Math.round((CALIBRATION_STEPS / (fastestMs * 1000)) * plantedUs);

subscribe("http.server.request.start", () => {
	work(steps);
});
