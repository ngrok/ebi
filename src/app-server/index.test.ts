import { createServer, errors } from "@ngrok/app-server";
import type { AppErrorEvent } from "@ngrok/app-server";
import { createTestServer } from "@ngrok/app-server/testing";
import { describe, expect, it } from "vitest";

import { runtime } from "./index.js";

describe("runtime", () => {
	it("gives app-server's errors() sink each error that ebi catches, on a 200 and after the answer starts", async () => {
		const events: AppErrorEvent[] = [];
		const serverModule = {
			default: {
				fetch: async (_request: Request, context?: { onError?: (error: unknown) => void }) => {
					// Why: a navigation payload with an error segment answers 200.
					context?.onError?.(new Error("loader failed"));
					// Why `highWaterMark: 0`: the hole fails only when the client reads the body.
					const body = new ReadableStream<Uint8Array>(
						{
							pull: (controller) => {
								context?.onError?.(new Error("hole failed"));
								controller.enqueue(new TextEncoder().encode("shell"));
								controller.close();
							},
						},
						{ highWaterMark: 0 },
					);
					return new Response(body, { status: 200 });
				},
			},
		};
		const server = await createTestServer({
			app: createServer({
				plugins: [
					errors({
						sink: (event) => {
							events.push(event);
						},
					}),
				],
			}),
			files: {},
			framework: runtime(serverModule, { mode: "production" }),
		});

		const response = await server.request("/");
		const text = await response.text();
		await server.close();

		expect([response.status, text]).toStrictEqual([200, "shell"]);
		expect(events.map((event) => [event.side, event.source, event.message])).toStrictEqual([
			["server", "framework", "loader failed"],
			["server", "framework", "hole failed"],
		]);
	});
});
