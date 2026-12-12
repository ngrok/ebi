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

const [root = ".", requests = "0", extraEvery = "0"] = process.argv.slice(2);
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
	if (!check) {
		await response.arrayBuffer();
		return;
	}
	const links = (await response.text()).match(/href="\/endpoints\/ep_\d{4}"/gu)?.length ?? 0;
	if (links !== ENDPOINT_LINKS) {
		throw new Error(
			`/endpoints has ${String(links)} endpoint links, not ${String(ENDPOINT_LINKS)}`,
		);
	}
}

for (let index = 1; index <= WARM; index += 1) {
	// oxlint-disable-next-line no-await-in-loop -- one request at a time.
	await render(index === WARM);
}
for (let index = 1; index <= Number(requests); index += 1) {
	// oxlint-disable-next-line no-await-in-loop -- one request at a time.
	await render();
	if (Number(extraEvery) > 0 && index % Number(extraEvery) === 0) {
		// oxlint-disable-next-line no-await-in-loop -- one request at a time.
		await render();
	}
}
