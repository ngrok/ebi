// Preloaded into the control server of `test/bench.ts`: it spends `EBI_PLANTED_CPU_US` of CPU time
// on each request to the process's HTTP servers. The bench must report this cost, or its server CPU
// check is blind. Why CPU time, not wall time: the server's own threads share its core, and a spin
// for a wall time that they interrupt spends less CPU than it asks for.
import { subscribe } from "node:diagnostics_channel";

const plantedUs = Number(process.env.EBI_PLANTED_CPU_US ?? 0);

subscribe("http.server.request.start", () => {
	const { user, system } = process.threadCpuUsage();
	const end = user + system + plantedUs;
	for (;;) {
		const now = process.threadCpuUsage();
		if (now.user + now.system >= end) {
			return;
		}
	}
});
