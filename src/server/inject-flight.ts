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

/**
 * The most bytes in one `String.fromCodePoint` call. Why: each byte is one argument, and the engine
 * throws a `RangeError` for a call with too many.
 */
const BASE64_SLICE = 32_768;

/** The base64 text of bytes of any length. */
function base64(bytes: Uint8Array): string {
	let binary = "";
	for (let start = 0; start < bytes.length; start += BASE64_SLICE) {
		binary += String.fromCodePoint(...bytes.subarray(start, start + BASE64_SLICE));
	}
	return btoa(binary);
}

/** Writes each Flight chunk as a script: as text when it is UTF-8, else as base64 bytes. */
async function writeFlight(
	flight: ReadableStream<Uint8Array>,
	controller: TransformStreamDefaultController<Uint8Array>,
	nonce: string | undefined,
): Promise<void> {
	const decoder = new TextDecoder("utf-8", { fatal: true });
	for await (const chunk of flight) {
		let data: string;
		try {
			data = JSON.stringify(decoder.decode(chunk, { stream: true }));
		} catch {
			data = `Uint8Array.from(atob(${JSON.stringify(base64(chunk))}), m => m.codePointAt(0))`;
		}
		controller.enqueue(script(data, nonce));
	}
	const rest = decoder.decode();
	if (rest.length > 0) {
		controller.enqueue(script(JSON.stringify(rest), nonce));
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
