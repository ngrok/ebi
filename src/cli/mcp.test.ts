import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { handle } from "./mcp.js";

async function call(name: string, input: Record<string, unknown>) {
	const response = (await handle({
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name, arguments: input },
	})) as { result: { isError?: boolean; content: { text: string }[] } };
	return {
		isError: response.result.isError === true,
		body: JSON.parse(response.result.content[0]?.text ?? "") as unknown,
	};
}

describe("ebi mcp", () => {
	it("answers initialize with the client's protocol version and a fallback for an unknown one", async () => {
		const known = await handle({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: { protocolVersion: "2025-03-26" },
		});
		const unknown = await handle({
			jsonrpc: "2.0",
			id: 2,
			method: "initialize",
			params: { protocolVersion: "1999-01-01" },
		});

		expect(known).toMatchObject({
			id: 1,
			result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } },
		});
		expect(unknown).toMatchObject({ id: 2, result: { protocolVersion: "2025-06-18" } });
	});

	it("sends no response to a notification and an error to an unknown method", async () => {
		await expect(
			handle({ jsonrpc: "2.0", method: "notifications/initialized" }),
		).resolves.toBeUndefined();
		await expect(
			handle({ jsonrpc: "2.0", id: 3, method: "resources/list" }),
		).resolves.toMatchObject({
			id: 3,
			error: { code: -32601 },
		});
	});

	it("lists each tool with an input schema", async () => {
		const response = (await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
			result: { tools: { name: string; inputSchema: { type: string } }[] };
		};

		expect(response.result.tools.map((tool) => tool.name)).toStrictEqual([
			"routes",
			"match",
			"explain",
			"errors",
			"add_route",
			"build",
		]);
		expect(response.result.tools.every((tool) => tool.inputSchema.type === "object")).toBe(true);
	});

	it("explains a code", async () => {
		await expect(call("explain", { code: "EBI_ROUTE_NO_MODULE" })).resolves.toStrictEqual({
			isError: false,
			body: expect.objectContaining({
				code: "EBI_ROUTE_NO_MODULE",
				fix: expect.stringContaining("server:"),
			}),
		});
	});

	it("returns a framework error as a tool error with its code and fix", async () => {
		const directory = mkdtempSync(path.join(tmpdir(), "ebi-mcp-"));
		const file = path.join(directory, "routes.ts");
		const core = path.resolve(import.meta.dirname, "../core/routes.ts");
		writeFileSync(
			file,
			`import { route } from ${JSON.stringify(core)};\nexport default [route("home", "/", { server: () => import("./home.tsx") })];\n`,
		);

		await expect(call("match", { url: "/items/1", routes: file })).resolves.toStrictEqual({
			isError: true,
			body: expect.objectContaining({ code: "EBI_NOT_FOUND", fix: expect.any(String) }),
		});
		await expect(call("match", { url: "/", routes: file })).resolves.toStrictEqual({
			isError: false,
			body: [{ id: "home", key: "home@/", params: {} }],
		});
	});
});
