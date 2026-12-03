// The HTML half of a document render, and the transform that puts the Flight data in the HTML. Each
// document request runs both. The page has the size of the app fixture's `/endpoints`: 50 rows.
// Why not the Flight encode: React's server build needs the `react-server` export condition, which
// this process does not have. `pnpm run bench` measures the whole render as server CPU per request.

import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.edge";
import { injectRSCPayload } from "rsc-html-stream/server";

import type { MicroCase } from "./run.ts";

const rows = Array.from({ length: 50 }, (_, index) => ({
	id: `ep_${String(index).padStart(4, "0")}`,
	url: `https://ep${index}.ngrok.app`,
	region: index % 2 === 0 ? "us" : "eu",
}));

function Page(): ReactNode {
	return createElement(
		"html",
		null,
		createElement("head", null, createElement("title", null, "Endpoints")),
		createElement(
			"body",
			null,
			createElement("h1", null, "Endpoints"),
			createElement(
				"ul",
				null,
				rows.map((row) =>
					createElement(
						"li",
						{ key: row.id },
						createElement("a", { href: `/endpoints/${row.id}` }, row.url),
						createElement("span", null, row.region),
					),
				),
			),
		),
	);
}

const encoder = new TextEncoder();
/** A Flight payload of the same page, in the 3 chunks that a server sends it in. */
const flight = [JSON.stringify(rows.slice(0, 10)), JSON.stringify(rows.slice(10)), "\n"].map(
	(text) => encoder.encode(`1:${text}\n`),
);
const html = [
	"<!DOCTYPE html><html><head><title>Endpoints</title></head><body>",
	`<ul>${rows.map((row) => `<li><a href="/endpoints/${row.id}">${row.url}</a></li>`).join("")}</ul>`,
	"</body></html>",
].map((text) => encoder.encode(text));

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(chunk);
			}
			controller.close();
		},
	});
}

/** Reads a stream to its end and returns its byte count. */
async function drain(stream: ReadableStream<Uint8Array>): Promise<number> {
	let bytes = 0;
	for await (const chunk of stream) {
		bytes += chunk.length;
	}
	return bytes;
}

/**
 * Budgets in units of the control (64 character codes summed). Local medians: 4,700 and 7,500. The
 * injection waits on `setTimeout(0)` for each batch of HTML, at least 1 ms in Node, so its time is
 * mostly the wait, not CPU.
 */
export const cases: MicroCase[] = [
	{
		name: "HTML render of a 50-row page",
		run: async () => drain(await renderToReadableStream(createElement(Page))),
		budget: 10_000,
	},
	{
		name: "inject Flight data into the HTML stream",
		run: async () => {
			// oxlint-disable-next-line typescript/no-unsafe-assignment -- rsc-html-stream types its stream as `ReadableStream<any>`; it carries bytes.
			const out: ReadableStream<Uint8Array> = streamOf(html).pipeThrough(
				injectRSCPayload(streamOf(flight)),
			);
			return drain(out);
		},
		budget: 15_000,
	},
];
