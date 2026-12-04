import { describe, expect, it, vi } from "vitest";

import { shellStream } from "./shell-stream.ts";

const encoder = new TextEncoder();

/** An HTML source that counts its reads and records its cancel. */
function source(chunks: string[]): {
	html: ReadableStream<Uint8Array>;
	state: { pulls: number; canceled?: unknown };
} {
	const state: { pulls: number; canceled?: unknown } = { pulls: 0 };
	const left = [...chunks];
	const html = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				state.pulls += 1;
				const next = left.shift();
				if (next == null) {
					controller.close();
				} else {
					controller.enqueue(encoder.encode(next));
				}
			},
			cancel(reason) {
				state.canceled = reason;
			},
		},
		// Why 0: the source then reads only when its consumer does.
		{ highWaterMark: 0 },
	);
	return { html, state };
}

async function texts(stream: ReadableStream<Uint8Array>): Promise<string[]> {
	const out: string[] = [];
	for await (const chunk of stream) {
		out.push(Buffer.from(chunk).toString());
	}
	return out;
}

describe("shellStream", () => {
	it("sends the head, then the script in one chunk with the first HTML", async () => {
		const { html } = source(["<p>one</p>", "<p>two</p>"]);
		const stream = shellStream(
			encoder.encode("<head>"),
			Promise.resolve({ script: encoder.encode("<script>1</script>"), html }),
		);

		await expect(texts(stream)).resolves.toStrictEqual([
			"<head>",
			"<script>1</script><p>one</p>",
			"<p>two</p>",
		]);
	});

	it("sends the script of a document whose HTML has no chunk", async () => {
		const { html } = source([]);
		const stream = shellStream(
			encoder.encode("<head>"),
			Promise.resolve({ script: encoder.encode("<script>1</script>"), html }),
		);

		await expect(texts(stream)).resolves.toStrictEqual(["<head>", "<script>1</script>"]);
	});

	it("gives the head a chunk of its own, so no later chunk can change it", async () => {
		const head = encoder.encode("<head>");
		const { html } = source(["<p>one</p>"]);
		const reader = shellStream(head, Promise.resolve({ html })).getReader();

		const first = await reader.read();

		expect(first.value).toBe(head);
	});

	it("reads the HTML only as fast as the client reads the document", async () => {
		const { html, state } = source(["<p>1</p>", "<p>2</p>", "<p>3</p>", "<p>4</p>"]);
		const reader = shellStream(encoder.encode("<head>"), Promise.resolve({ html })).getReader();
		await reader.read();

		// Why 1 and not 0: the stream holds one chunk for the client, as each web stream does. A stream
		// that reads ahead passes 1 before this check runs.
		await vi.waitFor(() => {
			expect(state.pulls).toBe(1);
		});

		await reader.read();

		await vi.waitFor(() => {
			expect(state.pulls).toBe(2);
		});
	});

	it("cancels the HTML when the client leaves before the HTML opens", async () => {
		const { html, state } = source(["<p>one</p>"]);
		let open: (rest: { html: ReadableStream<Uint8Array> }) => void = () => undefined;
		const rest = new Promise<{ html: ReadableStream<Uint8Array> }>((resolve) => {
			open = resolve;
		});
		const reader = shellStream(encoder.encode("<head>"), rest).getReader();
		await reader.read();
		// The stream now waits for the HTML to open.
		const pending = reader.read();
		await reader.cancel("gone");
		open({ html });
		await pending;

		await vi.waitFor(() => {
			expect(state.canceled).toBe("gone");
		});

		expect(state.pulls).toBe(0);
	});

	it("cancels the HTML when the client leaves after the HTML opened", async () => {
		const { html, state } = source(["<p>one</p>", "<p>two</p>"]);
		const reader = shellStream(encoder.encode("<head>"), Promise.resolve({ html })).getReader();
		await reader.read();
		await reader.read();
		await reader.cancel("gone");

		expect(state.canceled).toBe("gone");
	});

	it("fails with the error of a render that does not open", async () => {
		const failure = new Error("render failed");
		const reader = shellStream(encoder.encode("<head>"), Promise.reject(failure)).getReader();
		await reader.read();

		await expect(reader.read()).rejects.toBe(failure);
	});
});
