import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
		expect(known).toMatchObject({
			result: { instructions: expect.stringContaining("https://mantle.ngrok.com/mcp") },
		});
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

describe("ebi mcp input and envelopes", () => {
	it("refuses add_route with no id, a relative path, or an unknown kind, and writes nothing", async () => {
		const directory = mkdtempSync(path.join(tmpdir(), "ebi-mcp-"));
		const file = path.join(directory, "routes.ts");
		const core = path.resolve(import.meta.dirname, "../core/routes.ts");
		const source = `import { route } from ${JSON.stringify(core)};\nexport default [route("home", "/", { server: () => import("./home.tsx") })];\n`;
		writeFileSync(file, source);

		for (const input of [
			{ path: "/sales", routes: file },
			{ id: "sales", path: "sales", routes: file },
			{ id: "sales", path: "/sales", kind: "edge", routes: file },
			{ id: "../escape", path: "/sales", routes: file },
			{ id: "sales", path: "/sales", kind: null, routes: file },
		]) {
			await expect(call("add_route", input)).resolves.toMatchObject({ isError: true });
		}

		expect(readFileSync(file, "utf8")).toBe(source);
	});

	it("keys a match by its query when the page has a search schema", async () => {
		const directory = mkdtempSync(path.join(tmpdir(), "ebi-mcp-"));
		const file = path.join(directory, "routes.ts");
		const core = path.resolve(import.meta.dirname, "../core/routes.ts");
		writeFileSync(
			file,
			`import { route } from ${JSON.stringify(core)};
const search = { "~standard": { version: 1, vendor: "t", validate: (value) => ({ value }) } };
export default [route("regions", "/regions", { server: () => import("./r.tsx"), search })];
`,
		);

		await expect(call("match", { url: "/regions?zone=east", routes: file })).resolves.toStrictEqual(
			{
				isError: false,
				body: [{ id: "regions", key: "regions@/regions?zone=east", params: {} }],
			},
		);
	});

	it("answers an unknown tool with a protocol error and an unknown code with a tool error", async () => {
		await expect(
			handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "missing" } }),
		).resolves.toMatchObject({ id: 4, error: { code: -32602 } });
		await expect(call("explain", { code: "EBI_UNKNOWN" })).resolves.toMatchObject({
			isError: true,
		});
	});

	it("refuses arguments that are not an object, and a bad request id", async () => {
		await expect(
			handle({
				jsonrpc: "2.0",
				id: 5,
				method: "tools/call",
				params: { name: "errors", arguments: [] },
			}),
		).resolves.toMatchObject({ id: 5, error: { code: -32602 } });
		await expect(handle({ jsonrpc: "2.0", id: false, method: "ping" })).resolves.toMatchObject({
			error: { code: -32600 },
		});
		await expect(handle({ jsonrpc: "2.0", id: 1.5, method: "ping" })).resolves.toMatchObject({
			error: { code: -32600 },
		});
		await expect(handle({ jsonrpc: "2.0", id: 2 ** 53, method: "ping" })).resolves.toMatchObject({
			error: { code: -32600 },
		});
	});

	it("refuses null arguments, initialize params that are not an object, and an unknown argument", async () => {
		await expect(
			handle({
				jsonrpc: "2.0",
				id: 6,
				method: "tools/call",
				params: { name: "errors", arguments: null },
			}),
		).resolves.toMatchObject({ id: 6, error: { code: -32602 } });
		await expect(
			handle({ jsonrpc: "2.0", id: 7, method: "initialize", params: "oops" }),
		).resolves.toMatchObject({ id: 7, error: { code: -32602 } });
		await expect(call("errors", { toString: "x" })).resolves.toMatchObject({ isError: true });
	});

	it("refuses an envelope that is not JSON-RPC 2.0", async () => {
		await expect(handle({ jsonrpc: "1.0", id: 7, method: "ping" })).resolves.toMatchObject({
			id: 7,
			error: { code: -32600 },
		});
		await expect(handle(null)).resolves.toMatchObject({ id: null, error: { code: -32600 } });
	});
});
