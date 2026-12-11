// TEMPORARY experiment: CPU per request over successive windows of one process, by thread name.
import { readFileSync, readdirSync } from "node:fs";
import { parseArgs } from "node:util";

import { serveFixture } from "./harness.ts";

const { values } = parseArgs({
	options: { fixture: { type: "string", default: "app" }, windows: { type: "string", default: "20" } },
});
const UA =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
async function hammer(url: string, ms: number): Promise<number> {
	const end = performance.now() + ms;
	let count = 0;
	await Promise.all(
		Array.from({ length: 50 }, async () => {
			while (performance.now() < end) {
				const response = await fetch(`${url}/endpoints`, { headers: { "user-agent": UA } });
				await response.arrayBuffer();
				count += 1;
			}
		}),
	);
	return count;
}
function threads(pid: number): Map<string, number> {
	const out = new Map<string, number>();
	for (const task of readdirSync(`/proc/${String(pid)}/task`)) {
		try {
			const comm = readFileSync(`/proc/${String(pid)}/task/${task}/comm`, "utf8").trim();
			const run = Number(readFileSync(`/proc/${String(pid)}/task/${task}/schedstat`, "utf8").split(" ")[0]);
			const key = comm.replace(/\d+$/u, "#");
			out.set(key, (out.get(key) ?? 0) + run);
		} catch {
			// ended
		}
	}
	return out;
}
const server = await serveFixture(values.fixture);
try {
	let before = threads(server.pid);
	for (let w = 0; w < Number(values.windows); w += 1) {
		const n = await hammer(server.url, 1000);
		const after = threads(server.pid);
		const row: string[] = [];
		let total = 0;
		for (const [key, value] of after) {
			const d = value - (before.get(key) ?? 0);
			total += d;
			if (d / n > 5000) row.push(`${key}=${Math.round(d / n / 1000)}`);
		}
		process.stdout.write(`w${w} n=${n} total=${Math.round(total / n / 1000)}us ${row.join(" ")}\n`);
		before = after;
	}
} finally {
	server.close();
}
