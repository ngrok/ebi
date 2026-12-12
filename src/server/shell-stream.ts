function ignore(): void {
	// A source that is already closed or failed has nothing to cancel.
}

/**
 * A document that sends `head` at once, then the HTML of `render` as it comes, with each item of
 * `scripts` between two writes of the HTML render. Each item is one or more whole script elements.
 *
 * Where a script goes:
 * - Before the first HTML, in one chunk with it, so the host makes one write for the two.
 * - After the first HTML, when a read of the HTML is still open at the next turn of the event loop.
 *   Why: React writes the chunks of one flush in one turn, and it can split a tag over two of
 *   them. A read that stays open for a turn shows that no flush is in progress.
 * - After the HTML ended, at once.
 *
 * Why the HTML does not wait for a script: a boundary that needs no script must not arrive late.
 * Why a read only after a pull: a client that stops reading stops the render's output. Why `render`
 * gives a promise and not a stream that this function locks: a cancel before the first read must
 * reach the HTML.
 *
 * @example
 * shellStream(prelude, { render: async () => resume(app, postponed), scripts, after: queries });
 */
export function shellStream(
	head: Uint8Array,
	{
		render,
		scripts,
		after,
	}: {
		/** Starts the HTML render. */
		render: () => Promise<ReadableStream<Uint8Array>>;
		scripts?: AsyncIterable<Uint8Array> | undefined;
		/**
		 * The render starts when this settles, with or without an error. The head does not wait for
		 * it. A document that stops before then starts no render. With no `after`, the render starts
		 * at once.
		 */
		after?: Promise<unknown> | undefined;
	},
): ReadableStream<Uint8Array> {
	let stopped = false;
	const start = async (): Promise<ReadableStream<Uint8Array>> => {
		if (!stopped) {
			return render();
		}
		// Why an empty stream: a document that stopped in the wait has no reader for a render.
		return new ReadableStream<Uint8Array>({
			start(ended) {
				ended.close();
			},
		});
	};
	const html = after == null ? render() : after.then(start, start);
	// Why: a render that fails before the first read must not reject with no handler.
	html.catch(ignore);
	const source = scripts?.[Symbol.asyncIterator]();
	let body: ReadableStreamDefaultReader<Uint8Array> | undefined;
	/** The read of the HTML that is open now. */
	let open: Promise<unknown> | undefined;
	/** A script that waits for its place, and the function that asks for the next one. */
	let held: { script: Uint8Array; next: () => void } | undefined;
	let sentHtml = false;
	let htmlDone = false;
	let scriptsDone = source == null;

	/** Takes the script that waits, and lets the next one come. */
	function take(): Uint8Array | undefined {
		const taken = held;
		held = undefined;
		taken?.next();
		return taken?.script;
	}

	/** Sends the script that waits if `read` is still open at the next turn of the event loop. */
	function sendAtRest(
		controller: ReadableStreamDefaultController<Uint8Array>,
		read: Promise<unknown>,
	): void {
		setImmediate(() => {
			if (open !== read || stopped) {
				return;
			}
			const script = take();
			if (script != null) {
				controller.enqueue(script);
			}
		});
	}

	/** Holds a script until it has its place. */
	async function place(
		controller: ReadableStreamDefaultController<Uint8Array>,
		script: Uint8Array,
	): Promise<void> {
		return new Promise<void>((resolve) => {
			held = { script, next: resolve };
			if (sentHtml && open != null) {
				sendAtRest(controller, open);
			}
		});
	}

	/** Gives each script its place. The next script comes only when this one has its place. */
	async function readScripts(
		controller: ReadableStreamDefaultController<Uint8Array>,
		from: AsyncIterator<Uint8Array, unknown>,
	): Promise<void> {
		let item = await from.next();
		while (item.done !== true) {
			// `stop` ran while this function waited.
			if (stopped) {
				return;
			}
			if (htmlDone) {
				controller.enqueue(item.value);
			} else {
				await place(controller, item.value);
			}
			item = await from.next();
		}
		if (stopped) {
			return;
		}
		scriptsDone = true;
		if (htmlDone) {
			controller.close();
		}
	}

	/** Stops the HTML and the scripts. */
	async function stop(reason: unknown): Promise<void> {
		stopped = true;
		held?.next();
		source?.return?.().catch(ignore);
		if (body == null) {
			html.then(async (opened) => opened.cancel(reason)).catch(ignore);
			return;
		}
		await body.cancel(reason);
	}

	/** Sends the next chunk of the HTML, with the script that waits for the first HTML or for the end. */
	async function readHtml(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
		if (body == null) {
			const opened = await html;
			// `cancel` ran while the HTML opened, and it cancels the HTML.
			if (stopped) {
				return;
			}
			body = opened.getReader();
		}
		const read = body.read();
		open = read;
		if (held != null && sentHtml) {
			sendAtRest(controller, read);
		}
		const { done, value } = await read;
		open = undefined;
		if (stopped) {
			return;
		}
		// Why not with each later chunk: it can be the second chunk of one flush.
		const script = done || !sentHtml ? take() : undefined;
		if (done) {
			htmlDone = true;
			if (script != null) {
				controller.enqueue(script);
			}
			if (scriptsDone) {
				controller.close();
			}
			return;
		}
		sentHtml = true;
		if (script == null) {
			controller.enqueue(value);
			return;
		}
		const chunk = new Uint8Array(script.length + value.length);
		chunk.set(script);
		chunk.set(value, script.length);
		controller.enqueue(chunk);
	}

	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(head);
			if (source != null) {
				readScripts(controller, source)
					.catch(async (error: unknown) => {
						// Why the HTML too: the document cannot end without its scripts.
						controller.error(error);
						return stop(error);
					})
					.catch(ignore);
			}
		},
		async pull(controller) {
			// The HTML ended, and the stream waits for the last scripts.
			if (htmlDone) {
				return;
			}
			try {
				await readHtml(controller);
			} catch (error) {
				// Why: a script must not wait for its place in a document that failed.
				stop(error).catch(ignore);
				throw error;
			}
		},
		cancel: stop,
	});
}
