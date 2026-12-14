// Run by `test/bench-cpu.ts` under Valgrind: sends `GET /endpoints` to the built app fixture's
// handler in this process, with no HTTP server, so Valgrind counts the instructions of ebi's own
// work. With `extraEvery` above 0, it renders one more request after each `extraEvery` requests:
// the control's planted cost, which is ebi's own work, not a loop of another kind.
//
// Needs `--expose-gc`. A full collection starts the counted window and another ends it. Why: under
// `--predictable`, V8 marks only on allocation and in a task of the event loop. A major collection
// could start in the window and end after it. Where it ended depended on how many requests it
// spanned, so a count moved by tens of thousands of instructions for each request with no change in
// ebi's work (#254). Now no collection crosses an edge. Each count runs both forced collections,
// so the difference of two counts drops the first and most of the last. The scavenges and each
// major collection inside the window stay in the count.
//
// The fixture's API waits through a `wait` that this script injects, so its answer does not depend
// on the clock.
// With `inFlight` 1, the API answers in the next turn of the event loop, and one request runs at a
// time. With more, `inFlight` requests run at once, and the API answers after one turn for each
// millisecond of its latency. Then the objects of a request that waits live while the other
// requests allocate, as on a server under load, and V8 can move them to its old space (#250).
//
//   node ./test/count-requests.ts <checkout> <requests> [extraEvery] [inFlight]
import { pathToFileURL } from "node:url";

/**
 * Unmeasured requests first. Why: V8 compiles the hot functions in these, and a count that includes
 * them moves with when V8 does it.
 */
const WARM = 200;

const [root = ".", requests = "0", extraEvery = "0", inFlight = "1"] = process.argv.slice(2);
const { gc } = globalThis;
if (gc == null) {
	throw new Error("count-requests.ts needs `node --expose-gc`.");
}
/** One turn of the event loop, as a served request ends with. */
async function turn(): Promise<void> {
	await new Promise((resolve) => {
		setImmediate(resolve);
	});
}
// Why before the import: the fixture's routes read it when they load. See `WAIT_KEY` in the fixture.
Object.assign(globalThis, {
	[Symbol.for("ebi.fixture.wait")]: async (ms: number): Promise<void> => {
		for (let left = Number(inFlight) > 1 ? ms : 1; left > 0; left -= 1) {
			// oxlint-disable-next-line no-await-in-loop -- one turn after another.
			await turn();
		}
	},
});
const entry = `${root}/test/fixtures/app/build/server/rsc/index.js`;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the ebi build's server entry.
const build = (await import(pathToFileURL(entry).href)) as {
	default: { fetch: (request: Request) => Promise<Response> };
};

/** The links of the fixture's 20 endpoints that a whole `/endpoints` page has. */
const ENDPOINT_LINKS = 20;

/**
 * Sends one request. With `check`, it throws unless the page has each endpoint's link. Why: a page
 * that streams an error still answers 200, and an empty page would count as a cheap one. Why only
 * once: reading the text costs instructions that ebi does not spend.
 */
async function render(check = false): Promise<void> {
	const response = await build.default.fetch(
		new Request("http://localhost/endpoints", {
			headers: {
				"user-agent":
					"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
			},
		}),
	);
	if (response.status !== 200) {
		throw new Error(`/endpoints sent ${String(response.status)}`);
	}
	if (check) {
		const links = (await response.text()).match(/href="\/endpoints\/ep_\d{4}"/gu)?.length ?? 0;
		if (links !== ENDPOINT_LINKS) {
			throw new Error(
				`/endpoints has ${String(links)} endpoint links, not ${String(ENDPOINT_LINKS)}`,
			);
		}
	} else {
		await response.arrayBuffer();
	}
	// Why: a served request ends in a turn of the event loop, and V8 marks in such a turn.
	await turn();
}

/**
 * Sends `total` requests, `inFlight` at a time, and with `extra`, one more after each `extra`th.
 * Each in-flight slot takes the next number when its request ends, so the order is the same in
 * each run.
 */
async function send(total: number, extra = 0): Promise<void> {
	let next = 1;
	await Promise.all(
		Array.from({ length: Number(inFlight) }, async () => {
			while (next <= total) {
				const index = next;
				next += 1;
				// oxlint-disable-next-line no-await-in-loop -- each slot sends one request at a time.
				await render();
				if (extra > 0 && index % extra === 0) {
					// oxlint-disable-next-line no-await-in-loop -- each slot sends one request at a time.
					await render();
				}
			}
		}),
	);
}

// Why `WARM - 1`: the check request is the last unmeasured one.
await send(WARM - 1);
await render(true);
gc();
await send(Number(requests), Number(extraEvery));
gc();
