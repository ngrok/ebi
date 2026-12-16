// Preloaded into each server process of `test/bench-memory.ts`: a small HTTP server that answers
// with the memory of the process after forced collections. `/settled` answers after V8 gave its
// free pages back to the system. Why a preload: the bench starts each
// variant's own server, so no variant ships a memory route. Why its own HTTP server: `next start`
// serves from a child process with no channel to the bench.
import { subscribe } from "node:diagnostics_channel";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

/** What the probe answers with, in bytes. */
export type ProbeMemory = {
	/** The JavaScript heap that is in use, with the memory outside it that its objects hold. */
	heap: number;
	/**
	 * The resident set size: all memory of the process that is in RAM. Only the `/settled` read holds
	 * still from run to run.
	 */
	rss: number;
	/** The requests that the planted leak counted. 0 with no planted leak. */
	leaked: number;
};

/** The most collections for one read. The heap of each variant stopped falling after 4. */
const COLLECTIONS_MAX = 10;

/** Each number in an array takes 8 bytes of the heap. */
const BYTES_PER_ITEM = 8;

const directory = process.env.EBI_MEMORY_DIR;
if (directory != null) {
	setFlagsFromString("--expose-gc");
	// Why: V8 frees the bytecode of each function that did not run for 6 collections of its own,
	// about 4 MB one time in each variant. The fall comes after 4000 to 12000 requests, by how much
	// garbage the server makes, and a forced collection does not count. A read on each side of it
	// makes the slope negative, and a leak of 260 B for each request then reads as no growth.
	setFlagsFromString("--no-flush-bytecode");
	const collect = runInNewContext("gc") as (options?: {
		type: "major";
		execution: "sync";
		flavor: "last-resort";
	}) => void;
	/**
	 * The planted leak of the bench's control: with `EBI_MEMORY_LEAK`, the process keeps that many
	 * bytes for each request to its own servers. The bench must report it, or its leak check is blind.
	 */
	const leaked: number[][] = [];
	/**
	 * Collects until the heap in use stops falling. Why: a finalizer runs in a task after its
	 * collection and frees more, as when `AbortSignal.timeout()` clears its timer. After 2 collections
	 * with no wait, 56 to 157 requests were still in the heap, and the reads were 0.6 MB apart.
	 */
	const settle = async (): Promise<void> => {
		let before = Number.POSITIVE_INFINITY;
		for (let round = 0; round < COLLECTIONS_MAX; round += 1) {
			collect();
			const { heapUsed } = process.memoryUsage();
			if (heapUsed >= before) {
				return;
			}
			before = heapUsed;
			// Why a timer: the tasks of the finalizers run before it.
			await sleep(2);
		}
	};
	const probe = createServer((request, response) => {
		void (async () => {
			await settle();
			if (request.url === "/settled") {
				// Why last-resort: V8 keeps the pages that a usual collection frees, and gives them back by
				// its own timer, so the RSS moved by 80 MB from run to run.
				// Why not for each read: this one frees 4 MB of the heap that a usual one keeps.
				collect({ type: "major", execution: "sync", flavor: "last-resort" });
			}
			const { heapUsed, external, rss } = process.memoryUsage();
			const memory: ProbeMemory = { heap: heapUsed + external, rss, leaked: leaked.length };
			response.end(JSON.stringify(memory));
		})();
	});
	const leakBytes = Number(process.env.EBI_MEMORY_LEAK ?? 0);
	if (leakBytes > 0) {
		subscribe("http.server.request.start", (message) => {
			if (
				typeof message === "object" &&
				message != null &&
				Reflect.get(message, "server") !== probe
			) {
				leaked.push(Array.from({ length: leakBytes / BYTES_PER_ITEM }, () => leaked.length));
			}
		});
	}
	probe.listen(0, "127.0.0.1", () => {
		// Why a file for each process: the bench reads the memory of each process of a server.
		writeFileSync(
			join(directory, String(process.pid)),
			String((probe.address() as AddressInfo).port),
		);
	});
	// Why: the probe must not keep a process alive that would exit by itself.
	probe.unref();
}
