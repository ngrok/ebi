// Puts a page's Flight data into its HTML stream as inline scripts, which `rsc-html-stream/client`
// reads in the browser. It writes the scripts that `rsc-html-stream/server` writes, with three
// changes for each document: a batch of HTML waits one turn of the event loop (`setImmediate`), not
// `setTimeout(0)`, which is at least 1 ms in Node; the HTML bytes pass through with no decode and
// encode; and one stream reads both sources, with no `TransformStream` and no pipe between them.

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

/** Runs a function after the timers that are due now, such as the one that React DOM renders in. */
function afterTimerTurn(run: () => void): void {
	setTimeout(run, 0);
}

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
/**
 * The most bytes of Flight scripts that wait for HTML before the reads of the Flight data stop. Why
 * 64 KB: it is the high-water mark of a Node byte stream, so the scripts hold no more than a socket's
 * own queue does.
 */
const READ_AHEAD = 65_536;
// Why `ignoreBOM`: a byte order mark in the data is data, and the browser must get each byte.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function ignore(): void {
	// A reader that is already closed or failed has nothing to cancel.
}

/**
 * A new array with the bytes of each chunk, in order. Why not `Buffer.concat`: its result can share
 * the pool's memory, and a host can transfer a chunk.
 */
function joined(chunks: readonly Uint8Array[]): Uint8Array {
	let length = 0;
	for (const chunk of chunks) {
		length += chunk.length;
	}
	const out = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.length;
	}
	return out;
}

/**
 * The HTML of a document, with its Flight data as inline scripts and the closing tags at the end.
 * `head` goes out first, such as the prelude of a PPR shell. `scripts` go out before the first
 * Flight script, such as the Flight data that the build stored. The stream copies the scripts, so
 * each document can get the same arrays. It can pass `head` on as it is, so `head` must be this
 * document's own array.
 *
 * Why batches: React can split a tag over two chunks that it writes in the same turn, so a script
 * goes only after a batch. A read that is still open one turn later shows that the batch is whole.
 * The first script waits for the first batch, which holds the document's `<head>`. Why one chunk
 * for each turn: the host makes one write for it, so the head leaves with the first scripts, one
 * turn after the response starts. Why only HTML with bytes counts: a script before the doctype puts
 * the document in quirks mode, and a PPR shell can have an empty prelude. Why a read only after a
 * pull: a client that stops reading stops the render's output. Why `READ_AHEAD`: while the HTML has
 * not started, no script goes out, so the client's demand does not limit the scripts that wait.
 *
 * @example
 * withFlight({ html, flight, nonce });
 */
export function withFlight({
	head,
	html,
	flight,
	scripts = [],
	nonce,
}: {
	head?: Uint8Array;
	html: ReadableStream<Uint8Array> | Promise<ReadableStream<Uint8Array>>;
	flight: ReadableStream<Uint8Array>;
	scripts?: readonly Uint8Array[];
	nonce?: string | undefined;
}): ReadableStream<Uint8Array> {
	type Out = ReadableStreamDefaultController<Uint8Array>;
	const flightReader = flight.getReader();
	let opening: Promise<ReadableStreamDefaultReader<Uint8Array>> | undefined;
	let htmlReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	async function openHtml(): Promise<ReadableStreamDefaultReader<Uint8Array>> {
		opening ??= (async () => (await html).getReader())();
		htmlReader = await opening;
		return htmlReader;
	}
	/** The HTML chunks of this turn. */
	let batch: Uint8Array[] = head == null || head.length === 0 ? [] : [head];
	/** The scripts that wait for the end of a batch, and their size. */
	let waiting: Uint8Array[] = [...scripts];
	let waitingBytes = 0;
	/** The bytes of a character that the next Flight chunk completes. */
	let held = NO_BYTES;
	// A source is `reading` while one of its reads is not settled.
	let htmlReading = false;
	// Why a head counts: it is a whole batch, so the first scripts go out with no wait for the render.
	let htmlStarted = batch.length > 0;
	let htmlDone = false;
	let flightReading = false;
	let flightDone = false;
	let scheduled = false;
	/** The next flush runs after the timer that scripts with no HTML wait for. */
	let afterTimer = false;
	let ended = false;

	/**
	 * Cancels both sources. Why no wait for a render that is not open: its promise can stay pending.
	 * The cancel then runs when the render opens, and no read of it starts (see `readHtml`).
	 */
	async function stop(reason: unknown): Promise<void> {
		ended = true;
		const flightStopped = flightReader.cancel(reason);
		if (htmlReader == null) {
			openHtml()
				.then(async (reader) => reader.cancel(reason))
				.catch(ignore);
			await flightStopped;
			return;
		}
		await Promise.all([htmlReader.cancel(reason), flightStopped]);
	}

	function fail(out: Out, error: unknown): void {
		if (ended) {
			return;
		}
		out.error(error);
		stop(error).catch(ignore);
	}

	/** Runs `flush` in a later turn, and gives its error to the stream. */
	function later(out: Out, wait: (run: () => void) => void): void {
		scheduled = true;
		wait(() => {
			try {
				flush(out);
			} catch (error) {
				fail(out, error);
			}
		});
	}

	/** Runs one turn after a read, so each chunk that a source wrote in that turn is here. */
	function flush(out: Out): void {
		scheduled = false;
		if (ended) {
			return;
		}
		// Why a timer for scripts with no HTML: Flight writes a value's row in the turn that the value
		// settles, and React DOM writes the HTML that the value unblocks one timer later. After the
		// wait, the row and its HTML leave in one chunk, HTML first.
		if (!afterTimer && batch.length === 0 && waiting.length > 0 && !htmlDone) {
			afterTimer = true;
			later(out, afterTimerTurn);
			return;
		}
		afterTimer = false;
		const chunks = batch;
		batch = [];
		// Why: a host can transfer a chunk. One HTML chunk is the render's own array, and each other
		// chunk is a new array, so no script of the caller and no `TRAILER` leaves this module.
		const [alone] = chunks;
		let passes = chunks.length === 1;
		if ((htmlDone || (htmlStarted && htmlReading)) && waiting.length > 0) {
			chunks.push(...waiting);
			waiting = [];
			waitingBytes = 0;
			passes = false;
		}
		if (htmlDone && flightDone) {
			chunks.push(TRAILER);
			ended = true;
			passes = false;
		}
		if (chunks.length > 0) {
			out.enqueue(passes && alone != null ? alone : joined(chunks));
		}
		if (ended) {
			out.close();
		}
	}

	function schedule(out: Out): void {
		if (scheduled || ended) {
			return;
		}
		later(out, nextTurn);
	}

	/** Whether the client asked for more than the stream holds. */
	function wanted(out: Out): boolean {
		return (out.desiredSize ?? 0) > 0;
	}

	function readHtml(out: Out): void {
		if (htmlReading || htmlDone || ended) {
			return;
		}
		htmlReading = true;
		void (async () => {
			const reader = htmlReader ?? (await openHtml());
			// The stream ended while the render opened. `stop` cancels the render.
			if (ended) {
				return;
			}
			const { done, value } = await reader.read();
			htmlReading = false;
			if (done) {
				htmlDone = true;
			} else if (value.length > 0) {
				htmlStarted = true;
				batch.push(withoutTrailer(value));
			}
			// Why: the rest of this turn's batch is in the stream already.
			if (!done && wanted(out)) {
				readHtml(out);
			}
			schedule(out);
		})().catch((error: unknown) => {
			fail(out, error);
		});
	}

	function queue(flightScript: Uint8Array): void {
		waiting.push(flightScript);
		waitingBytes += flightScript.length;
	}

	/**
	 * Reads one Flight chunk into a script: text when it is UTF-8, else base64 bytes. Why no stream
	 * decoder: one that fails drops the bytes that it holds. So `held` keeps the start of a character
	 * that the next chunk completes, and each call of `decode` gets whole characters.
	 */
	function readFlight(out: Out): void {
		if (flightReading || flightDone || ended || waitingBytes >= READ_AHEAD) {
			return;
		}
		flightReading = true;
		void (async () => {
			const { done, value } = await flightReader.read();
			flightReading = false;
			if (done) {
				flightDone = true;
				// A stream that ends inside a character: the bytes go out as they are.
				if (held.length > 0) {
					queue(bytesScript(held, nonce));
				}
			} else {
				const bytes = held.length > 0 ? Buffer.concat([held, value]) : value;
				const end = bytes.length - heldCount(bytes);
				try {
					queue(script(JSON.stringify(decoder.decode(bytes.subarray(0, end))), nonce));
					// Why a copy: the source can use the memory of its chunk again.
					held = end < bytes.length ? new Uint8Array(bytes.subarray(end)) : NO_BYTES;
				} catch {
					queue(bytesScript(bytes, nonce));
					held = NO_BYTES;
				}
				if (wanted(out)) {
					readFlight(out);
				}
			}
			schedule(out);
		})().catch((error: unknown) => {
			fail(out, error);
		});
	}

	// Why: a render that fails before the first read must not reject with no handler.
	if (html instanceof Promise) {
		html.catch(ignore);
	}
	return new ReadableStream<Uint8Array>({
		pull(out) {
			readHtml(out);
			readFlight(out);
			// Why: a chunk that waited for this pull goes out one turn after the reads start.
			if (batch.length > 0 || waiting.length > 0 || (htmlDone && flightDone)) {
				schedule(out);
			}
		},
		async cancel(reason) {
			await stop(reason);
		},
	});
}
