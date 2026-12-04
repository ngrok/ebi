// Puts a page's Flight data into its HTML stream as inline scripts, which `rsc-html-stream/client`
// reads in the browser. It writes what `rsc-html-stream/server` writes, with two changes for each
// document: a batch of HTML waits one turn of the event loop (`setImmediate`), not `setTimeout(0)`,
// which is at least 1 ms in Node; and the HTML bytes pass through with no decode and encode.

const encoder = new TextEncoder();
const TRAILER = encoder.encode("</body></html>");

/** Runs a function after the I/O of this turn of the event loop. */
const nextTurn: (run: () => void) => void =
	typeof setImmediate === "function"
		? (run) => {
				setImmediate(run);
			}
		: (run) => {
				setTimeout(run, 0);
			};

/** A chunk with the document's closing tags cut off its end, or the chunk itself. */
function withoutTrailer(chunk: Uint8Array): Uint8Array {
	const start = chunk.length - TRAILER.length;
	if (start < 0) {
		return chunk;
	}
	for (let index = 0; index < TRAILER.length; index++) {
		if (chunk[start + index] !== TRAILER[index]) {
			return chunk;
		}
	}
	return chunk.subarray(0, start);
}

/**
 * Escapes `<!--` and `</script` in script text. Why not `<\/script`: `0</script/` is valid JS (a
 * regular expression), and that escape would change it.
 */
function escapeScript(code: string): string {
	return code
		.replaceAll("<!--", String.raw`<\!--`)
		.replaceAll(/<\/(?<tag>script)/giu, String.raw`</\$<tag>`);
}

function script(data: string, nonce: string | undefined): Uint8Array {
	const text = escapeScript(`(self.__FLIGHT_DATA||=[]).push(${data})`);
	return encoder.encode(`<script${nonce == null ? "" : ` nonce="${nonce}"`}>${text}</script>`);
}

/** A script that pushes bytes. Why `Buffer`: it makes the base64 in native code, with no string of one character for each byte. */
function bytesScript(bytes: Uint8Array, nonce: string | undefined): Uint8Array {
	const base64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("base64");
	return script(`Uint8Array.from(atob(${JSON.stringify(base64)}), m => m.codePointAt(0))`, nonce);
}

/**
 * The count of bytes at the end of valid UTF-8 that start a character and do not complete it. A
 * stream decoder holds these bytes until the next chunk.
 */
function heldCount(bytes: Uint8Array): number {
	for (let back = 1; back <= 3 && back <= bytes.length; back++) {
		const byte = bytes[bytes.length - back] ?? 0;
		if (byte < 128) {
			return 0;
		}
		// A lead byte: `110xxxxx` starts 2 bytes, `1110xxxx` starts 3, and `11110xxx` starts 4.
		if (byte >= 192) {
			let size = 2;
			if (byte >= 224) {
				size = byte >= 240 ? 4 : 3;
			}
			return back < size ? back : 0;
		}
	}
	return 0;
}

const NO_BYTES = new Uint8Array(0);

/** Writes each Flight chunk as a script: as text when it is UTF-8, else as base64 bytes. */
async function writeFlight(
	flight: ReadableStream<Uint8Array>,
	controller: TransformStreamDefaultController<Uint8Array>,
	nonce: string | undefined,
): Promise<void> {
	let decoder = new TextDecoder("utf-8", { fatal: true });
	/** The bytes that the decoder holds: the start of a character that the next chunk completes. */
	let held = NO_BYTES;
	for await (const chunk of flight) {
		try {
			const text = decoder.decode(chunk, { stream: true });
			// Why with the held bytes: a short chunk can add to a character and not complete it.
			const seen = held.length > 0 && chunk.length < 3 ? Buffer.concat([held, chunk]) : chunk;
			held = seen.slice(seen.length - heldCount(seen));
			controller.enqueue(script(JSON.stringify(text), nonce));
		} catch {
			// Why the held bytes too: a decoder that fails drops them, and they are not in this chunk.
			controller.enqueue(
				bytesScript(held.length > 0 ? Buffer.concat([held, chunk]) : chunk, nonce),
			);
			held = NO_BYTES;
			decoder = new TextDecoder("utf-8", { fatal: true });
		}
	}
	// A stream that ends inside a character: the bytes go out as they are.
	if (held.length > 0) {
		controller.enqueue(bytesScript(held, nonce));
	}
}

/**
 * A transform for an HTML stream that adds the Flight stream as scripts and ends with the closing
 * tags. Why batches: React can split a tag over two chunks that it writes in the same turn, so a
 * script goes only between batches.
 *
 * @example
 * html.pipeThrough(injectFlight(flight, { nonce }));
 */
export function injectFlight(
	flight: ReadableStream<Uint8Array>,
	{ nonce }: { nonce?: string | undefined } = {},
): TransformStream<Uint8Array, Uint8Array> {
	let batch: Uint8Array[] = [];
	let scheduled = false;
	let flightDone: Promise<void> | undefined;
	function flushBatch(controller: TransformStreamDefaultController<Uint8Array>): void {
		for (const chunk of batch) {
			controller.enqueue(withoutTrailer(chunk));
		}
		batch = [];
		scheduled = false;
	}
	return new TransformStream({
		transform(chunk, controller) {
			batch.push(chunk);
			if (scheduled) {
				return;
			}
			scheduled = true;
			nextTurn(() => {
				try {
					flushBatch(controller);
				} catch (error) {
					controller.error(error);
					return;
				}
				flightDone ??= writeFlight(flight, controller, nonce).catch((error: unknown) => {
					controller.error(error);
				});
			});
		},
		async flush(controller) {
			// Why first: the HTML ended, so the batch is whole, and the scripts go after the first HTML.
			flushBatch(controller);
			flightDone ??= writeFlight(flight, controller, nonce);
			await flightDone;
			controller.enqueue(TRAILER);
		},
	});
}
