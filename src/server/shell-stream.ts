function ignore(): void {
	// A source that is already closed or failed has nothing to cancel.
}

/**
 * A document that sends `head` at once, then the HTML of `rest` when it opens. `script` goes out in
 * one chunk with the first HTML, so the host makes one write for the two.
 *
 * Why a read only after a pull: a client that stops reading stops the render's output. Why `rest`
 * is a promise and not a stream that this function locks: a cancel before the first read must reach
 * the HTML.
 *
 * @example
 * shellStream(prelude, (async () => ({ script, html: await resume(app, postponed) }))());
 */
export function shellStream(
	head: Uint8Array,
	rest: Promise<{ script?: Uint8Array | undefined; html: ReadableStream<Uint8Array> }>,
): ReadableStream<Uint8Array> {
	// Why: a render that fails before the first read must not reject with no handler.
	rest.catch(ignore);
	let body: ReadableStreamDefaultReader<Uint8Array> | undefined;
	let script: Uint8Array | undefined;
	let stopped = false;
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(head);
		},
		async pull(controller) {
			if (body == null) {
				const opened = await rest;
				// `cancel` ran while the HTML opened, and it cancels the HTML.
				if (stopped) {
					return;
				}
				({ script } = opened);
				body = opened.html.getReader();
			}
			const { done, value } = await body.read();
			if (done) {
				if (script != null) {
					controller.enqueue(script);
				}
				controller.close();
				return;
			}
			if (script == null) {
				controller.enqueue(value);
				return;
			}
			const chunk = new Uint8Array(script.length + value.length);
			chunk.set(script);
			chunk.set(value, script.length);
			script = undefined;
			controller.enqueue(chunk);
		},
		async cancel(reason) {
			stopped = true;
			if (body == null) {
				rest.then(async (opened) => opened.html.cancel(reason)).catch(ignore);
				return;
			}
			await body.cancel(reason);
		},
	});
}
