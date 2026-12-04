import { runInNewContext } from "node:vm";

import { injectRSCPayload } from "rsc-html-stream/server";
import { describe, expect, it } from "vitest";

import { withFlight } from "./inject-flight.ts";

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

const decoder = new TextDecoder();

/** A stream that the test writes to, with the reason of its cancel. */
function manual(): {
	stream: ReadableStream<Uint8Array>;
	controller: ReadableStreamDefaultController<Uint8Array>;
	cancelled: () => unknown;
} {
	let reason: unknown;
	let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
	const stream = new ReadableStream<Uint8Array>({
		start(streamController) {
			controller = streamController;
		},
		cancel(why) {
			reason = why;
		},
	});
	if (controller == null) {
		throw new Error("the stream did not start");
	}
	return { stream, controller, cancelled: () => reason };
}

async function text(stream: ReadableStream<Uint8Array>): Promise<string> {
	return new Response(stream).text();
}

/** The one list that `rsc-html-stream/client` reads. */
const FLIGHT_LIST = "__FLIGHT_DATA";

/** The bytes that the scripts of a document push, in order, as the browser reads them. */
function pushedBytes(document: string): Uint8Array {
	const self: Record<string, (string | Uint8Array)[]> = {};
	for (const match of document.matchAll(/<script>(?<code>[^]*?)<\/script>/gu)) {
		runInNewContext(match.groups?.code ?? "", { self, atob, Uint8Array });
	}
	return Buffer.concat(
		(self[FLIGHT_LIST] ?? []).map((item) =>
			typeof item === "string" ? encoder.encode(item) : item,
		),
	);
}

const html = [
	"<!DOCTYPE html><html><head></head><body><div cl",
	'ass="a">hi</div>',
	"</body></html>",
];
// Why these chunks: text with `</script>` and `<!--` to escape, a character that two chunks
// split, bytes that are not UTF-8, and a byte that looks like the start of a character and is not.
const flight = [
	'0:["$","div",null,{"children":"</script><!--"}]\n',
	Uint8Array.of(226, 130),
	Uint8Array.of(172),
	Uint8Array.of(255, 254, 1),
	Uint8Array.of(255),
	"1:{}\n",
];

describe("withFlight", () => {
	it.each([
		["with no nonce", {}],
		["with a nonce", { nonce: "n0nce" }],
	])("writes what rsc-html-stream writes, %s", async (_name, options) => {
		const ours = await text(
			withFlight({ html: streamOf(html), flight: streamOf(flight), ...options }),
		);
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
		// Why 255 first: no UTF-8 text holds this byte, so the chunk goes out as base64. Why a pattern:
		// a wrong byte at any offset must fail the check.
		const bytes = Uint8Array.from({ length: 1_000_000 }, (_value, index) => index % 251);
		bytes[0] = 255;
		const out = await text(withFlight({ html: streamOf(html), flight: streamOf([bytes]) }));

		expect(Buffer.from(pushedBytes(out)).equals(bytes)).toBe(true);
		expect(out.endsWith("</script></body></html>")).toBe(true);
	});

	it("keeps the start of a character from the chunk before a binary chunk", async () => {
		// Characters of 1, 3, 4, and 2 bytes, then a byte that is not UTF-8.
		const bytes = Uint8Array.of(...encoder.encode("a€😀é"), 255);
		const last = bytes.length - 1;
		// Each way to split the text in two, then each byte as its own chunk.
		const splits = Array.from({ length: last - 1 }, (_value, index) => [
			bytes.subarray(0, index + 1),
			bytes.subarray(index + 1),
		]);
		splits.push([
			...[...bytes.subarray(0, last)].map((byte) => Uint8Array.of(byte)),
			bytes.subarray(last),
		]);
		for (const chunks of splits) {
			// oxlint-disable-next-line no-await-in-loop -- one document for each split.
			const out = await text(withFlight({ html: streamOf(html), flight: streamOf(chunks) }));

			expect([...pushedBytes(out)]).toStrictEqual([...bytes]);
		}
	});

	it.each([
		// Why: a decoder drops these three bytes when they start its input.
		["a byte order mark after a binary chunk", [[49, 58, 111, 52, 44], [255], [239, 187, 191]]],
		["a character over two chunks, then a binary chunk", [[240], [159, 152], [255]]],
		["a byte order mark at the start of a later text chunk", [[97], [239, 187, 191, 98]]],
	])("sends each byte, in order: %s", async (_name, chunks) => {
		const flightChunks = chunks.map((chunk) => Uint8Array.from(chunk));
		const out = await text(withFlight({ html: streamOf(html), flight: streamOf(flightChunks) }));

		expect([...pushedBytes(out)]).toStrictEqual(chunks.flat());
	});

	it("keeps the start of a character when the source uses its buffer again", async () => {
		const buffer = Buffer.from([226]);
		let sent = 0;
		// Why no queue: each pull then runs after the reader took the chunk before.
		const source = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					if (sent === 2) {
						controller.close();
						return;
					}
					buffer[0] = sent === 0 ? 226 : 255;
					controller.enqueue(buffer);
					sent += 1;
				},
			},
			{ highWaterMark: 0 },
		);
		const out = await text(withFlight({ html: streamOf(html), flight: source }));

		expect([...pushedBytes(out)]).toStrictEqual([226, 255]);
	});

	it("writes the bytes of a stream that ends inside a character", async () => {
		const bytes = Uint8Array.of(97, 226, 130);
		const out = await text(withFlight({ html: streamOf(html), flight: streamOf([bytes]) }));

		expect([...pushedBytes(out)]).toStrictEqual([...bytes]);
		expect(out.endsWith("</script></body></html>")).toBe(true);
	});

	it("sends the head with the first scripts, before the render has HTML", async () => {
		const render = manual();
		const out = withFlight({
			head: encoder.encode("<p>shell</p>"),
			html: render.stream,
			flight: streamOf(["0:{}\n"]),
			scripts: [encoder.encode("<script>built</script>")],
		}).getReader();

		const first = decoder.decode((await out.read()).value);
		render.controller.enqueue(encoder.encode("<p>hole</p></body></html>"));
		render.controller.close();
		const rest = decoder.decode((await out.read()).value);

		expect(first).toBe(
			String.raw`<p>shell</p><script>built</script><script>(self.__FLIGHT_DATA||=[]).push("0:{}\n")</script>`,
		);
		expect(rest).toBe("<p>hole</p></body></html>");
		await expect(out.read()).resolves.toStrictEqual({ done: true, value: undefined });
	});

	it("sends a row in one chunk with the HTML that React writes one timer later", async () => {
		const render = manual();
		const rows = manual();
		const out = withFlight({ html: render.stream, flight: rows.stream }).getReader();
		render.controller.enqueue(encoder.encode("<p>shell</p>"));
		const first = decoder.decode((await out.read()).value);

		// As when a value settles: Flight writes its row at once, and React DOM renders in a timer.
		rows.controller.enqueue(encoder.encode("1:{}\n"));
		setTimeout(() => {
			render.controller.enqueue(encoder.encode("<p>hole</p>"));
		}, 0);
		const second = decoder.decode((await out.read()).value);
		await out.cancel();

		expect(first).toBe("<p>shell</p>");
		expect(second).toBe(
			String.raw`<p>hole</p><script>(self.__FLIGHT_DATA||=[]).push("1:{}\n")</script>`,
		);
	});

	it("cancels the render and the Flight stream when the client goes away", async () => {
		const render = manual();
		const rows = manual();
		const out = withFlight({
			head: encoder.encode("<p>shell</p>"),
			html: Promise.resolve(render.stream),
			flight: rows.stream,
		}).getReader();
		await out.read();

		await out.cancel("gone");

		expect(render.cancelled()).toBe("gone");
		expect(rows.cancelled()).toBe("gone");
	});

	it("writes the Flight data of an HTML stream with no chunk", async () => {
		const out = await text(withFlight({ html: streamOf([]), flight: streamOf(["1:{}\n"]) }));

		expect(out).toBe(
			String.raw`<script>(self.__FLIGHT_DATA||=[]).push("1:{}\n")</script></body></html>`,
		);
	});
});
