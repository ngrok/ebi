// TEMPORARY experiment: a planted CPU cost for each request, for the CPU gate's control.
// Spins for EBI_CPU_PLANT_US microseconds on each request.
import { subscribe } from "node:diagnostics_channel";

const ns = BigInt(Math.round(Number(process.env.EBI_CPU_PLANT_US ?? 0) * 1000));
subscribe("http.server.request.start", () => {
	const end = process.hrtime.bigint() + ns;
	while (process.hrtime.bigint() < end) {
		// spin
	}
});
