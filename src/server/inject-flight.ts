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
export function escapeScript(code: string): string {
	// Why: most script text is JSON with no `<`, and one scan for it costs less than the two below.
	if (!code.includes("<")) {
		return code;
	}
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

/** Whether `next` can follow the lead byte `lead` in UTF-8. Four lead bytes limit the byte after them. */
function canFollow(lead: number, next: number): boolean {
	if (lead === 224) {
		return next >= 160;
	}
	if (lead === 237) {
		return next <= 159;
	}
	if (lead === 240) {
		return next >= 144;
	}
	return lead !== 244 || next <= 143;
}

/**
 * The count of bytes at the end of a chunk that start a character and do not complete it: a lead
 * byte, then fewer bytes than the lead byte needs. It is 0 when the bytes cannot start a character,
 * such as 255, so a binary chunk that ends with them goes out at once.
 */
function heldCount(bytes: Uint8Array): number {
	for (let back = 1; back <= 3 && back <= bytes.length; back++) {
		const at = bytes.length - back;
		const lead = bytes[at] ?? 0;
		if (lead < 128) {
			return 0;
		}
		if (lead >= 192) {
			// A lead byte: `110xxxxx` starts 2 bytes, `1110xxxx` starts 3, and `11110xxx` starts 4.
			let size = 2;
			if (lead >= 224) {
				size = lead >= 240 ? 4 : 3;
			}
			// UTF-8 has no lead byte below 194 or above 244.
			const valid =
				lead >= 194 && lead <= 244 && (back === 1 || canFollow(lead, bytes[at + 1] ?? 0));
			return valid && back < size ? back : 0;
		}
	}
	return 0;
}

const NO_BYTES = new Uint8Array(0);
// Why `ignoreBOM`: a byte order mark in the data is data, and the browser must get each byte.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Each Flight chunk as a script: as text when it is UTF-8, else as base64 bytes. Why no stream
 * decoder: one that fails drops the bytes that it holds. So this function holds the start of a
 * character that the next chunk completes, and each call of `decode` gets whole characters.
 *
 * @yields One script element for each chunk.
 */
export async function* flightScripts(
	flight: ReadableStream<Uint8Array>,
	nonce: string | undefined,
): AsyncGenerator<Uint8Array, void, undefined> {
	let held = NO_BYTES;
	for await (const chunk of flight) {
		const bytes = held.length > 0 ? Buffer.concat([held, chunk]) : chunk;
		const end = bytes.length - heldCount(bytes);
		let out: Uint8Array;
		try {
			out = script(JSON.stringify(decoder.decode(bytes.subarray(0, end))), nonce);
			// Why a copy: the source can use the memory of its chunk again.
			held = end < bytes.length ? new Uint8Array(bytes.subarray(end)) : NO_BYTES;
		} catch {
			out = bytesScript(bytes, nonce);
			held = NO_BYTES;
		}
		yield out;
	}
	// A stream that ends inside a character: the bytes go out as they are.
	if (held.length > 0) {
		yield bytesScript(held, nonce);
	}
}

async function writeScripts(
	scripts: AsyncIterable<Uint8Array>,
	controller: TransformStreamDefaultController<Uint8Array>,
): Promise<void> {
	for await (const item of scripts) {
		controller.enqueue(item);
	}
}

/**
 * A transform for an HTML stream that adds the Flight stream as scripts and ends with the closing
 * tags.
 *
 * @example
 * html.pipeThrough(injectFlight(flight, { nonce }));
 */
export function injectFlight(
	flight: ReadableStream<Uint8Array>,
	{ nonce }: { nonce?: string | undefined } = {},
): TransformStream<Uint8Array, Uint8Array> {
	return injectScripts(flightScripts(flight, nonce));
}

/**
 * A transform for an HTML stream that adds each item of `scripts`, one or more whole script
 * elements, after the first HTML, and ends with the closing tags. Why batches: React can split a
 * tag over two chunks that it writes in the same turn, so a script goes only between batches.
 *
 * @example
 * html.pipeThrough(injectScripts(queryScripts(sent, nonce, DATA_PAGE)));
 */
export function injectScripts(
	scripts: AsyncIterable<Uint8Array>,
): TransformStream<Uint8Array, Uint8Array> {
	let batch: Uint8Array[] = [];
	let scheduled = false;
	let scriptsDone: Promise<void> | undefined;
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
				scriptsDone ??= writeScripts(scripts, controller).catch((error: unknown) => {
					controller.error(error);
				});
			});
		},
		async flush(controller) {
			// Why first: the HTML ended, so the batch is whole, and the scripts go after the first HTML.
			flushBatch(controller);
			scriptsDone ??= writeScripts(scripts, controller);
			await scriptsDone;
			// Why a copy: a host can transfer a chunk, and that detaches its memory for each later document.
			controller.enqueue(new Uint8Array(TRAILER));
		},
	});
}
