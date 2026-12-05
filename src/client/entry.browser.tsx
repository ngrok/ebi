// The client environment entry: decodes the document's Flight data and hydrates the router.
import { createFromFetch, createFromReadableStream } from "@vitejs/plugin-rsc/browser";
import { hydrateRoot } from "react-dom/client";
import { rscStream } from "rsc-html-stream/client";
import { createQueryClient } from "virtual:ebi/query";

import { BUILT_DOCUMENT, BUILT_PAGE } from "../core/routes.js";
import type { BuiltPage, NavPayload, Payload, Segment } from "../core/routes.js";
import { builtPayload, Router, setDecoder } from "./router.js";
import type { SentLists } from "./router.js";

setDecoder({
	fetchPayload: async (response) => createFromFetch<NavPayload>(response),
	readSegment: async (stream) => createFromReadableStream<Segment>(stream),
});

// oxlint-disable-next-line typescript/no-unsafe-assignment -- rsc-html-stream types its stream as `ReadableStream<any>`; it carries bytes.
const stream: ReadableStream<Uint8Array> = rscStream;

/** The queries of a `BuiltPage`, when the server's script pushes them to `sent`. */
async function sentQueries(sent: (string | 0)[]): Promise<SentLists> {
	const item =
		sent[0] ??
		(await new Promise<string | 0>((resolve) => {
			// The script runs later: it calls `push`.
			sent.push = (later) => {
				resolve(later);
				return 1;
			};
		}));
	return item === 0
		? createFromReadableStream<SentLists>(stream)
		: // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server wrote this JSON from its entries.
			(JSON.parse(item) as SentLists);
}

/** The payload of a document that takes its layouts from the build (see `BuiltPage`). */
async function builtDocument(page: BuiltPage): Promise<Payload> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server writes this text with the page.
	const text = Reflect.get(globalThis, BUILT_DOCUMENT) as string;
	return builtPayload({
		built: await createFromReadableStream<Payload>(new Blob([text]).stream()),
		page,
		lists: page.sent == null ? null : sentQueries(page.sent),
	});
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server writes this value.
const page = Reflect.get(globalThis, BUILT_PAGE) as BuiltPage | undefined;
const initial =
	page == null ? await createFromReadableStream<Payload>(stream) : await builtDocument(page);
// The document's one Query client, from the app's `ebi({ query: { client } })` module or ebi's default.
const client = createQueryClient();
hydrateRoot(document, <Router initial={initial} client={client} />);
