// The worker that runs the build's prerender. `prerenderInWorker` in `./index.ts` starts it. Why a
// worker: it has its own module cache, so each build in one process loads its own server files.
import { parentPort, workerData } from "node:worker_threads";

import type { build } from "../server/entry.rsc.js";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `prerenderInWorker` passes this shape.
const { entry, dotenvKeys } = workerData as { entry: string; dotenvKeys: string[] };
try {
	// oxlint-disable-next-line typescript/no-unsafe-assignment -- `import()` of a built file has no type; it is this package's rsc entry.
	const module: { build: typeof build } = await import(entry);
	// oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker's MessagePort has no origin.
	parentPort?.postMessage({ result: await module.build({ dotenvKeys }) });
} catch (error) {
	// Why the fields: an error loses its class and its fields when it goes to another thread.
	const sent = {
		message: error instanceof Error ? error.message : String(error),
		stack: error instanceof Error ? error.stack : undefined,
		name: error instanceof Error ? error.name : undefined,
		code: typeof error === "object" && error != null && "code" in error ? error.code : undefined,
	};
	// oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker's MessagePort has no origin.
	parentPort?.postMessage({ error: sent });
}
