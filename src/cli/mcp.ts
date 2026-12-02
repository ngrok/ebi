// `ebi mcp`: a Model Context Protocol server on stdio, so an agent can drive the CLI with typed tools.
//
// Why no MCP SDK: the SDK adds about 8 MB and zod to every app that installs ebi. This server needs
// stdio and four JSON-RPC methods (`initialize`, `ping`, `tools/list`, `tools/call`), which fit here.

import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";

import packageJson from "../../package.json" with { type: "json" };
import { errors, isErrorCode, EbiError } from "../core/errors.js";
import { routeManifest } from "../core/manifest.js";
import { addRoute, loadRoutes, matchUrl } from "./commands.js";

/** The protocol versions this server speaks, newest first. */
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = [
	"Drives @ngrok/ebi, a React framework on Vite, for the app in the current directory.",
	"Call `routes` before you edit app/routes.ts, and `match` to find the route that renders a URL.",
	"Use `add_route` to add a page: it edits routes.ts and writes the module.",
	"Each ebi error has a stable code, such as EBI_ROUTE_NO_MODULE. Call `explain` with the code for its cause and its fix.",
	"Call `build` after a change. It runs `vite build` and returns each EBI_ code that the output names, and the client JavaScript size.",
].join("\n");

const routesOption = {
	routes: {
		type: "string",
		description: "The routes file, relative to the app root. Default: app/routes.ts.",
	},
} as const;

type Tool = {
	name: string;
	description: string;
	inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
	run: (input: Record<string, unknown>) => Promise<unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value != null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

const EBI_CODE = /\bEBI_[A-Z_]+\b/gu;

/** Runs `vite build` in the cwd and returns what an agent needs from it: the error codes, the tail, and the JS size. */
async function build(): Promise<unknown> {
	// Why from the cwd: the app's own Vite builds it, as `vite build` would.
	const require = createRequire(path.resolve("package.json"));
	const vitePackage = require.resolve("vite/package.json");
	const vite = path.join(path.dirname(vitePackage), "bin/vite.js");
	const child = spawn(process.execPath, [vite, "build"], { stdio: ["ignore", "pipe", "pipe"] });
	let output = "";
	child.stdout.on("data", (chunk: Buffer) => {
		output += chunk.toString();
	});
	child.stderr.on("data", (chunk: Buffer) => {
		output += chunk.toString();
	});
	const exitCode = await new Promise<number>((resolve) => {
		child.on("close", (code) => {
			resolve(code ?? 1);
		});
	});
	const codes = [...new Set(output.match(EBI_CODE))].filter((code) => isErrorCode(code));
	return {
		ok: exitCode === 0,
		exitCode,
		errors: codes.map((code) => ({ code, cause: errors[code].cause, fix: errors[code].fix })),
		clientJsGzipBytes: exitCode === 0 ? clientJsBytes("build/client") : null,
		// Why the tail: the cause of a failed build is at the end, and the whole log would fill the context.
		output: output.slice(-4000),
	};
}

/** The gzip size of each `.js` file under a directory, summed. */
function clientJsBytes(directory: string): number {
	let total = 0;
	for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
		if (entry.isFile() && entry.name.endsWith(".js")) {
			total += gzipSync(readFileSync(path.join(entry.parentPath, entry.name))).length;
		}
	}
	return total;
}

const tools: Tool[] = [
	{
		name: "routes",
		description:
			"Lists each route of the app as JSON: id, path, kind (layout, server, or client), params, parent, prerender, and prefetch.",
		inputSchema: { type: "object", properties: { ...routesOption } },
		run: async (input) => routeManifest(await loadRoutes(text(input.routes) ?? "app/routes.ts")),
	},
	{
		name: "match",
		description:
			"Returns the segments that render a URL, outermost first, with each segment's cache key and params. Returns EBI_NOT_FOUND when no route matches.",
		inputSchema: {
			type: "object",
			properties: {
				url: { type: "string", description: "A path or URL, such as /endpoints/ep_1." },
				...routesOption,
			},
			required: ["url"],
		},
		run: async (input) => {
			const url = text(input.url) ?? "";
			const matches = await matchUrl(url, text(input.routes) ?? "app/routes.ts");
			if (matches == null) {
				throw new EbiError({ code: "EBI_NOT_FOUND", detail: url });
			}
			return matches;
		},
	},
	{
		name: "explain",
		description: "Returns the cause and the fix of an ebi error code, such as EBI_ROUTE_NO_MODULE.",
		inputSchema: {
			type: "object",
			properties: { code: { type: "string", description: "An error code that starts with EBI_." } },
			required: ["code"],
		},
		run: async (input) => {
			const code = text(input.code) ?? "";
			if (!isErrorCode(code)) {
				return { error: "unknown code", code, known: Object.keys(errors) };
			}
			return { code, ...errors[code] };
		},
	},
	{
		name: "errors",
		description: "Returns the whole ebi error catalog: each code with its cause and its fix.",
		inputSchema: { type: "object", properties: {} },
		run: async () => errors,
	},
	{
		name: "add_route",
		description:
			"Adds a page to routes.ts and writes its module. A server route renders on the server and can have a loader and an action. A client route renders in the browser and navigates with no server request. The routes file keeps its comments and format.",
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "string", description: "A unique route id. It is the segment's cache key." },
				path: { type: "string", description: "The URL pattern, such as /endpoints/:endpointId." },
				kind: { type: "string", enum: ["server", "client"], description: "Default: server." },
				parent: {
					type: "string",
					description: "The id of the layout to add the route to. Default: the first layout.",
				},
				module: {
					type: "string",
					description: "The module file to write. Default: next to the other route modules.",
				},
				...routesOption,
			},
			required: ["id", "path"],
		},
		run: async (input) => {
			const kind = input.kind === "client" ? "client" : "server";
			const files = await addRoute({
				id: text(input.id) ?? "",
				path: text(input.path) ?? "",
				kind,
				routesFile: text(input.routes) ?? "app/routes.ts",
				moduleFile: text(input.module),
				parent: text(input.parent),
			});
			return { id: input.id, path: input.path, kind, files };
		},
	},
	{
		name: "build",
		description:
			"Runs `vite build` in the app root. Returns ok, each EBI_ error in the output with its fix, the gzip size of the client JavaScript, and the end of the log.",
		inputSchema: { type: "object", properties: {} },
		run: build,
	},
];

type Request = {
	jsonrpc: "2.0";
	id?: string | number | null;
	method: string;
	params?: Record<string, unknown>;
};

/** The result of one tool call, in the MCP shape. A thrown `EbiError` becomes a tool error with its code and fix. */
async function callTool(name: unknown, input: unknown): Promise<unknown> {
	const tool = tools.find((candidate) => candidate.name === name);
	if (tool == null) {
		return { isError: true, content: [{ type: "text", text: `Unknown tool: ${String(name)}` }] };
	}
	try {
		const result = await tool.run(isRecord(input) ? input : {});
		return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
	} catch (error) {
		const body =
			error instanceof EbiError
				? { code: error.code, message: error.message, fix: error.fix }
				: { message: String(error) };
		return { isError: true, content: [{ type: "text", text: JSON.stringify(body, null, 2) }] };
	}
}

/**
 * The response to one JSON-RPC request, or `undefined` for a notification.
 *
 * @example
 * await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
 */
export async function handle(request: Request): Promise<unknown> {
	if (request.id == null) {
		return undefined;
	}
	const reply = (result: unknown) => ({ jsonrpc: "2.0", id: request.id, result });
	switch (request.method) {
		case "initialize": {
			const asked = text(request.params?.protocolVersion);
			return reply({
				protocolVersion:
					asked != null && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
				capabilities: { tools: {} },
				serverInfo: { name: "ebi", version: packageJson.version },
				instructions: INSTRUCTIONS,
			});
		}
		case "ping": {
			return reply({});
		}
		case "tools/list": {
			return reply({ tools: tools.map(({ run: _run, ...tool }) => tool) });
		}
		case "tools/call": {
			return reply(await callTool(request.params?.name, request.params?.arguments));
		}
		default: {
			return {
				jsonrpc: "2.0",
				id: request.id,
				error: { code: -32601, message: `Method not found: ${request.method}` },
			};
		}
	}
}

/** Serves MCP on stdin and stdout, one JSON-RPC message for each line, until stdin ends. */
export async function serveMcp(): Promise<void> {
	const lines = createInterface({ input: process.stdin });
	for await (const line of lines) {
		if (line.trim() !== "") {
			await respond(line);
		}
	}
}

/** Answers one line of stdin on stdout. */
async function respond(line: string): Promise<void> {
	let response: unknown;
	try {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `handle` checks each field it reads
		response = await handle(JSON.parse(line) as Request);
	} catch {
		response = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
	}
	if (response != null) {
		process.stdout.write(`${JSON.stringify(response)}\n`);
	}
}
