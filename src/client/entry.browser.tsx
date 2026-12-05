// The client environment entry: decodes the document's Flight data and hydrates the router.
import { createFromFetch, createFromReadableStream } from "@vitejs/plugin-rsc/browser";
import { hydrateRoot } from "react-dom/client";
import { rscStream } from "rsc-html-stream/client";

import { BUILT_DOCUMENT, BUILT_PAGE } from "../core/routes.js";
import type {
	BuiltPage,
	HoleData,
	NavPayload,
	Payload,
	QueryEntry,
	Segment,
} from "../core/routes.js";
import { builtPayload, CLIENT_RENDER_DIGEST, loadHole, Router, setDecoder } from "./router.js";

setDecoder({
	fetchPayload: async (response) => createFromFetch<NavPayload>(response),
	readSegment: async (stream) => createFromReadableStream<Segment>(stream),
});

function digestOf(value: unknown): unknown {
	return typeof value === "object" && value != null && "digest" in value ? value.digest : null;
}

/** Whether React reports the planned client-render handoff, which is not an error. */
function isHandoff(error: unknown): boolean {
	const cause = error instanceof Error ? error.cause : undefined;
	return digestOf(error) === CLIENT_RENDER_DIGEST || digestOf(cause) === CLIENT_RENDER_DIGEST;
}

// oxlint-disable-next-line typescript/no-unsafe-assignment -- rsc-html-stream types its stream as `ReadableStream<any>`; it carries bytes.
const stream: ReadableStream<Uint8Array> = rscStream;

/** The queries of a `BuiltPage`, when the server's script pushes them to `sent`. */
async function sentQueries(sent: (string | 0)[]): Promise<QueryEntry[]> {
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
		? createFromReadableStream<QueryEntry[]>(stream)
		: // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server wrote this JSON from its entries.
			(JSON.parse(item) as QueryEntry[]);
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
		queries: page.sent == null ? null : sentQueries(page.sent),
	});
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server writes this value.
const page = Reflect.get(globalThis, BUILT_PAGE) as BuiltPage | undefined;
const initial =
	page == null ? await createFromReadableStream<Payload>(stream) : await builtDocument(page);
hydrateRoot(document, <Router initial={initial} />, {
	onRecoverableError(error) {
		if (!isHandoff(error)) {
			reportError(error);
		}
	},
});
