// The client environment entry: decodes the document's Flight data and hydrates the router.
import { createFromFetch, createFromReadableStream } from "@vitejs/plugin-rsc/browser";
import { hydrateRoot } from "react-dom/client";
import { rscStream } from "rsc-html-stream/client";

import { BUILT_DOCUMENT, BUILT_PAGE, DATA_PAGE } from "../core/routes.js";
import type {
	BuiltPage,
	DataPage,
	HoleData,
	NavPayload,
	Payload,
	Segment,
} from "../core/routes.js";
import { builtPayload, dataPayload, loadHole, Router, setDecoder } from "./router.js";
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
	const built = await createFromReadableStream<Payload>(new Blob([text]).stream());
	// Why a dynamic import: only a page with a `dynamic` route loads the hole code.
	if (EBI_DYNAMIC_ROUTES && page.holes != null) {
		const [{ holePayload }, data] = await Promise.all([
			loadHole(),
			createFromReadableStream<HoleData>(stream),
		]);
		return holePayload({ built, page, queries: data.queries, holes: await data.segments });
	}
	return builtPayload({
		built,
		page,
		lists: page.sent == null ? null : sentQueries(page.sent),
	});
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server writes this value.
const page = Reflect.get(globalThis, BUILT_PAGE) as BuiltPage | undefined;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server writes this value.
const data = Reflect.get(globalThis, DATA_PAGE) as DataPage | undefined;

/** The payload of the document: from its `DataPage`, from the build's document, or from its Flight data. */
async function initialPayload(): Promise<Payload> {
	if (data != null) {
		return dataPayload(data, data.sent == null ? null : sentQueries(data.sent));
	}
	return page == null ? createFromReadableStream<Payload>(stream) : builtDocument(page);
}

const initial = await initialPayload();
hydrateRoot(document, <Router initial={initial} />);
