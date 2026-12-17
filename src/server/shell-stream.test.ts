import { describe, expect, it, vi } from "vitest";

import { shellStream } from "./shell-stream.ts";

const encoder = new TextEncoder();

/** An HTML source that the check feeds, as React feeds its stream: `flush` writes its chunks in one turn. */
function render(): {
	html: ReadableStream<Uint8Array>;
	flush: (...chunks: string[]) => void;
	end: () => void;
	state: { pulls: number; canceled?: unknown };
} {
	const state: { pulls: number; canceled?: unknown } = { pulls: 0 };
	let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
	const html = new ReadableStream<Uint8Array>(
		{
			start(started) {
				controller = started;
			},
			pull() {
				state.pulls += 1;
			},
			cancel(reason) {
				state.canceled = reason;
			},
		},
		// Why 0: the source then reads only when its consumer does.
		{ highWaterMark: 0 },
	);
	return {
		html,
		state,
		flush: (...chunks) => {
			for (const chunk of chunks) {
				controller?.enqueue(encoder.encode(chunk));
			}
		},
		end: () => {
			controller?.close();
		},
	};
}

/** Scripts that the check sends one at a time. */
function scriptSource(): {
	scripts: AsyncIterable<Uint8Array>;
	send: (script: string) => void;
	end: () => void;
	fail: (error: unknown) => void;
	state: { returned: boolean };
} {
	const state = { returned: false };
	const queue: IteratorResult<Uint8Array, undefined>[] = [];
	let failure: { error: unknown } | undefined;
	let wake: (() => void) | undefined;
	const settle = (): void => {
		wake?.();
		wake = undefined;
	};
	const scripts: AsyncIterable<Uint8Array> = {
		[Symbol.asyncIterator]: () => ({
			async next() {
				if (queue.length === 0 && failure == null) {
					await new Promise<void>((resolve) => {
						wake = resolve;
					});
				}
				if (failure != null) {
					throw failure.error;
				}
				return queue.shift() ?? { done: true, value: undefined };
			},
			async return() {
				state.returned = true;
				settle();
				return { done: true, value: undefined };
			},
		}),
	};
	return {
		scripts,
		state,
		send: (script) => {
			queue.push({ done: false, value: encoder.encode(script) });
			settle();
		},
		end: () => {
			queue.push({ done: true, value: undefined });
			settle();
		},
		fail: (error) => {
			failure = { error };
			settle();
		},
	};
}

/** Reads a stream into a list that grows while the check runs. */
function collect(stream: ReadableStream<Uint8Array>): { chunks: string[]; done: Promise<void> } {
	const chunks: string[] = [];
	const done = (async () => {
		for await (const chunk of stream) {
			chunks.push(Buffer.from(chunk).toString());
		}
	})();
	return { chunks, done };
}

const head = encoder.encode("<head>");

describe("shellStream", () => {
	it("sends the head, then a script in one chunk with the first HTML", async () => {
		const { html, flush, end } = render();
		const { scripts, send, end: endScripts } = scriptSource();
		const { chunks, done } = collect(shellStream(head, { render: async () => html, scripts }));
		send("<script>1</script>");
		endScripts();
		// Why a wait: the script must wait for the HTML, not go out by itself.
		await vi.waitFor(() => {
			expect(chunks).toStrictEqual(["<head>"]);
		});
		flush("<p>one</p>", "<p>two</p>");
		end();
		await done;

		expect(chunks).toStrictEqual(["<head>", "<script>1</script><p>one</p>", "<p>two</p>"]);
	});

	it("sends HTML that is ready before a script is", async () => {
		const { html, flush, end } = render();
		const { scripts, send, end: endScripts } = scriptSource();
		const { chunks, done } = collect(shellStream(head, { render: async () => html, scripts }));
		flush("<p>early</p>");

		// Why: a boundary that needs no script must not wait for a slow query.
		await vi.waitFor(() => {
			expect(chunks).toStrictEqual(["<head>", "<p>early</p>"]);
		});

		send("<script>1</script>");

		// The HTML is at rest, so the script goes out with no more HTML.
		await vi.waitFor(() => {
			expect(chunks).toStrictEqual(["<head>", "<p>early</p>", "<script>1</script>"]);
		});

		endScripts();
		flush("<p>late</p>");
		end();
		await done;

		expect(chunks.at(-1)).toBe("<p>late</p>");
	});

	it("puts no script between two chunks that the render wrote in one turn", async () => {
		const { html, flush, end } = render();
		const { scripts, send, end: endScripts } = scriptSource();
		const { chunks, done } = collect(shellStream(head, { render: async () => html, scripts }));
		flush("<p>first</p>");
		await vi.waitFor(() => {
			expect(chunks).toHaveLength(2);
		});
		// Why in one turn with the script: React can split a tag over two chunks of one write.
		send("<script>1</script>");
		flush("<p cla", 'ss="x">split</p>');
		endScripts();
		end();
		await done;

		expect(chunks.join("")).toBe('<head><p>first</p><p class="x">split</p><script>1</script>');
	});

	it("sends each script that comes after the HTML ended, then ends", async () => {
		const { html, end } = render();
		const { scripts, send, end: endScripts } = scriptSource();
		const { chunks, done } = collect(shellStream(head, { render: async () => html, scripts }));
		end();
		await vi.waitFor(() => {
			expect(chunks).toStrictEqual(["<head>"]);
		});
		send("<script>1</script>");
		send("<script>2</script>");
		endScripts();
		await done;

		expect(chunks).toStrictEqual(["<head>", "<script>1</script>", "<script>2</script>"]);
	});

	it("gives the head a chunk of its own, so no later chunk can change it", async () => {
		const { html } = render();
		const reader = shellStream(head, { render: async () => html }).getReader();

		const first = await reader.read();

		expect(first.value).toBe(head);
	});

	it("reads the HTML only as fast as the client reads the document", async () => {
		const { html, flush, state } = render();
		const reader = shellStream(head, { render: async () => html }).getReader();
		await reader.read();

		// Why 1 and not 0: the stream holds one chunk for the client, as each web stream does. A stream
		// that reads ahead passes 1 before this check runs.
		await vi.waitFor(() => {
			expect(state.pulls).toBe(1);
		});

		flush("<p>1</p>");
		await reader.read();

		await vi.waitFor(() => {
			expect(state.pulls).toBe(2);
		});
	});

	it("cancels the HTML and the scripts when the client leaves before the HTML opens", async () => {
		const { html, state } = render();
		const { scripts, state: scriptState } = scriptSource();
		let open: (stream: ReadableStream<Uint8Array>) => void = () => undefined;
		const opening = new Promise<ReadableStream<Uint8Array>>((resolve) => {
			open = resolve;
		});
		const reader = shellStream(head, { render: async () => opening, scripts }).getReader();
		await reader.read();
		// The stream now waits for the HTML to open.
		const pending = reader.read();
		await reader.cancel("gone");
		open(html);
		await pending;

		await vi.waitFor(() => {
			expect(state.canceled).toBe("gone");
		});

		expect(state.pulls).toBe(0);
		expect(scriptState.returned).toBe(true);
	});

	it("cancels the HTML while a script is not ready, such as a slow query", async () => {
		const { html, flush, state } = render();
		const { scripts, state: scriptState } = scriptSource();
		const reader = shellStream(head, { render: async () => html, scripts }).getReader();
		await reader.read();
		flush("<p>one</p>");
		await reader.read();
		await reader.cancel("gone");

		expect(state.canceled).toBe("gone");
		expect(scriptState.returned).toBe(true);
	});

	it("sends the head at once, and starts the render when the wait ends", async () => {
		const { html, flush, end } = render();
		const start = vi.fn<() => Promise<ReadableStream<Uint8Array>>>(async () => html);
		const { promise: queries, resolve: settle } = Promise.withResolvers<undefined>();
		const { chunks, done } = collect(shellStream(head, { render: start, after: queries }));
		await vi.waitFor(() => {
			expect(chunks).toStrictEqual(["<head>"]);
		});

		// Why a turn of the event loop: a render that starts with no wait starts before it.
		await new Promise((resolve) => {
			setImmediate(resolve);
		});

		expect(start).not.toHaveBeenCalled();

		settle(undefined);
		flush("<p>hole</p>");
		end();
		await done;

		expect(start).toHaveBeenCalledTimes(1);
		expect(chunks).toStrictEqual(["<head>", "<p>hole</p>"]);
	});

	it("starts the render when the wait ends with an error", async () => {
		const { html, flush, end } = render();
		const { promise: queries, reject: fail } = Promise.withResolvers<undefined>();
		const { chunks, done } = collect(
			shellStream(head, { render: async () => html, after: queries }),
		);

		fail(new Error("a query failed"));
		flush("<p>error boundary</p>");
		end();
		await done;

		expect(chunks).toStrictEqual(["<head>", "<p>error boundary</p>"]);
	});

	it("starts no render when the client leaves in the wait", async () => {
		const start = vi.fn<() => Promise<ReadableStream<Uint8Array>>>();
		const { scripts, state } = scriptSource();
		const { promise: queries, resolve: settle } = Promise.withResolvers<undefined>();
		const reader = shellStream(head, { render: start, scripts, after: queries }).getReader();
		await reader.read();
		const pending = reader.read();
		await reader.cancel("gone");
		settle(undefined);

		await expect(pending).resolves.toStrictEqual({ done: true, value: undefined });

		// Why a turn of the event loop: the wait ends in a microtask after `settle`.
		await new Promise((resolve) => {
			setImmediate(resolve);
		});

		expect(start).not.toHaveBeenCalled();
		expect(state.returned).toBe(true);
	});

	it("fails with the error of a render that does not open, and stops the scripts", async () => {
		const failure = new Error("render failed");
		const { scripts, state } = scriptSource();
		const reader = shellStream(head, {
			render: async () => {
				throw failure;
			},
			scripts,
		}).getReader();
		await reader.read();

		await expect(reader.read()).rejects.toBe(failure);

		expect(state.returned).toBe(true);
	});

	it("fails with the error of the scripts, and cancels the HTML", async () => {
		const failure = new Error("scripts failed");
		const { html, state } = render();
		const { scripts, fail } = scriptSource();
		const reader = shellStream(head, { render: async () => html, scripts }).getReader();
		await reader.read();
		const pending = reader.read();
		fail(failure);

		await expect(pending).rejects.toBe(failure);

		await vi.waitFor(() => {
			expect(state.canceled).toBe(failure);
		});
	});
});
