// Loads documents of one built fixture in this process, and writes how many of their requests are
// still in memory after a garbage collection, as one line of stdout.
// Usage: node --expose-gc test/request-memory.ts <fixture> <path> [count] [abort]
// With `abort`, the client of each document leaves after the first bytes.
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { fixturesDirectory } from "./harness.ts";

const [name = "app-client", path = "/", count = "5", end = "read"] = process.argv.slice(2);
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build's entry has this shape.
const build = (await import(
	pathToFileURL(join(fixturesDirectory, name, "build", "server", "rsc", "index.js")).href
)) as { default: { fetch: (request: Request, context: { nonce: string }) => Promise<Response> } };

/** Why Chrome's: the server reads a request with no browser's user agent as a bot's. */
const USER_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

/** Loads one document to its end, and returns a weak reference to its request. */
async function load(): Promise<WeakRef<Request>> {
	// Why a signal: a host gives each request one, and aborts it when the client leaves.
	const client = new AbortController();
	const request = new Request(`http://app.example${path}`, {
		headers: { "user-agent": USER_AGENT },
		signal: client.signal,
	});
	const response = await build.default.fetch(request, { nonce: "bm9uY2U" });
	if (end !== "abort") {
		await response.text();
		return new WeakRef(request);
	}
	const reader = response.body?.getReader();
	await reader?.read();
	client.abort();
	try {
		while ((await reader?.read())?.done === false) {
			// The rest of the document.
		}
	} catch {
		// A body that fails has ended too.
	}
	return new WeakRef(request);
}

const requests: WeakRef<Request>[] = [];
for (let index = 0; index < Number(count); index++) {
	requests.push(await load());
}
if (globalThis.gc == null) {
	throw new Error("run with --expose-gc");
}
// Why more than one collection, each after a wait: a stream releases what it holds in a later task.
for (let round = 0; round < 10; round++) {
	await new Promise((resolve) => {
		setTimeout(resolve, 20);
	});
	globalThis.gc();
}
process.stdout.write(`${requests.filter((request) => request.deref() != null).length}\n`);
