// React's boot: decodes the document's Flight data and hydrates the router. The browser runtime
// (`entry.browser.ts`) imports it only when the page needs React.
import { createFromFetch, createFromReadableStream } from "@vitejs/plugin-rsc/browser";
import { hydrateRoot } from "react-dom/client";
import { rscStream } from "rsc-html-stream/client";

import type { NavPayload, Payload, Segment } from "../core/routes.js";
import { CLIENT_RENDER_DIGEST, Router, setDecoder } from "./router.js";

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
const initial = await createFromReadableStream<Payload>(stream);
hydrateRoot(document, <Router initial={initial} />, {
	onRecoverableError(error) {
		if (!isHandoff(error)) {
			reportError(error);
		}
	},
});
