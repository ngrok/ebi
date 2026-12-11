// Run by `test/bench-cpu.ts` under Valgrind: sends `GET /endpoints` to the built app fixture's
// handler in this process, with no HTTP server, so Valgrind counts the instructions of ebi's own
// work. With `extraEvery` above 0, it renders one more request after each `extraEvery` requests:
// the control's planted cost, which is ebi's own work, not a loop of another kind.
//
//   node ./test/count-requests.ts <checkout> <requests> [extraEvery]
import { pathToFileURL } from "node:url";

/**
 * Unmeasured requests first. Why: V8 compiles the hot functions in these, and a count that includes
 * them moves with when V8 does it.
 */
const WARM = 200;

/**
 * Timers of up to this many ms run as immediates. Why: the fixture API waits 50 ms, and a 0 ms timer
 * fires after 1 ms of wall time. Under Valgrind on a busy runner, those timers fired at other points
 * between the render's steps, so the event loop took other turns and 4 counts of one build were up
 * to 4% apart. Immediates run in the order that the code makes them, with no clock. The render's
 * cutoffs, 250 ms and more, keep their clock.
 */
const IMMEDIATE_MS = 100;
const clockTimeout = globalThis.setTimeout;
const clockClear = globalThis.clearTimeout;
const immediates = new WeakSet<object>();
globalThis.setTimeout = ((
	callback: (...args: unknown[]) => void,
	ms?: number,
	...args: unknown[]
) => {
	if ((ms ?? 0) > IMMEDIATE_MS) {
		return clockTimeout(callback, ms, ...args);
	}
	const immediate = setImmediate(callback, ...args);
	immediates.add(immediate);
	return immediate;
}) as typeof setTimeout;
globalThis.clearTimeout = ((handle?: Parameters<typeof clearTimeout>[0]) => {
	if (handle != null && typeof handle === "object" && immediates.has(handle)) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the handle came from setImmediate.
		clearImmediate(handle as unknown as NodeJS.Immediate);
	} else {
		clockClear(handle);
	}
}) as typeof clearTimeout;

const [root = ".", requests = "0", extraEvery = "0"] = process.argv.slice(2);
const entry = `${root}/test/fixtures/app/build/server/rsc/index.js`;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the ebi build's server entry.
const build = (await import(pathToFileURL(entry).href)) as {
	default: { fetch: (request: Request) => Promise<Response> };
};

async function render(): Promise<void> {
	const response = await build.default.fetch(
		new Request("http://localhost/endpoints", {
			headers: {
				"user-agent":
					"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
			},
		}),
	);
	await response.arrayBuffer();
	if (response.status !== 200) {
		throw new Error(`/endpoints sent ${String(response.status)}`);
	}
}

for (let index = 0; index < WARM; index += 1) {
	// oxlint-disable-next-line no-await-in-loop -- one request at a time.
	await render();
}
for (let index = 1; index <= Number(requests); index += 1) {
	// oxlint-disable-next-line no-await-in-loop -- one request at a time.
	await render();
	if (Number(extraEvery) > 0 && index % Number(extraEvery) === 0) {
		// oxlint-disable-next-line no-await-in-loop -- one request at a time.
		await render();
	}
}
