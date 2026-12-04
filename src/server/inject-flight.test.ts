import { injectRSCPayload } from "rsc-html-stream/server";
import { describe, expect, it } from "vitest";

import { injectFlight } from "./inject-flight.ts";

const encoder = new TextEncoder();

/** A stream that sends its chunks in one turn, as React writes one flush. */
function streamOf(chunks: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
			}
			controller.close();
		},
	});
}

async function text(stream: ReadableStream<Uint8Array>): Promise<string> {
	return new Response(stream).text();
}

const html = [
	"<!DOCTYPE html><html><head></head><body><div cl",
	'ass="a">hi</div>',
	"</body></html>",
];
// Why these chunks: text with `</script>` and `<!--` to escape, and bytes that are not UTF-8.
const flight = ['0:["$","div",null,{"children":"</script><!--"}]\n', new Uint8Array([255, 254, 1])];

describe("injectFlight", () => {
	it.each([
		["with no nonce", {}],
		["with a nonce", { nonce: "n0nce" }],
	])("writes what rsc-html-stream writes, %s", async (_name, options) => {
		const ours = await text(streamOf(html).pipeThrough(injectFlight(streamOf(flight), options)));
		// oxlint-disable-next-line typescript/no-unsafe-assignment -- rsc-html-stream types its stream as `ReadableStream<any>`; it carries bytes.
		const piped: ReadableStream<Uint8Array> = streamOf(html).pipeThrough(
			injectRSCPayload(streamOf(flight), options),
		);
		const theirs = await text(piped);

		expect(ours).toBe(theirs);
		expect(ours).toContain('<div class="a">hi</div><script');
		expect(ours.endsWith("</script></body></html>")).toBe(true);
	});

	it("writes a binary chunk of 1 MB, such as a large `Uint8Array` prop", async () => {
		// Why 255: no UTF-8 text holds this byte, so the chunk goes out as base64.
		const bytes = new Uint8Array(1_000_000).fill(255);
		const out = await text(streamOf(html).pipeThrough(injectFlight(streamOf([bytes]))));
		const base64 = /atob\("(?<data>[^"]+)"\)/u.exec(out)?.groups?.data ?? "";

		expect(Buffer.from(base64, "base64").equals(bytes)).toBe(true);
		expect(out.endsWith("</script></body></html>")).toBe(true);
	});

	it("writes the Flight data of an HTML stream with no chunk", async () => {
		const out = await text(streamOf([]).pipeThrough(injectFlight(streamOf(["1:{}\n"]))));

		expect(out).toBe(
			String.raw`<script>(self.__FLIGHT_DATA||=[]).push("1:{}\n")</script></body></html>`,
		);
	});
});
