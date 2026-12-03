// `ebi mcp`: a Model Context Protocol server on stdio, so an agent can drive the CLI with typed tools.
//
// Why no MCP SDK: the SDK adds about 8 MB and zod to every app that installs ebi. This server needs
// stdio and four JSON-RPC methods (`initialize`, `ping`, `tools/list`, `tools/call`), which fit here.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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

/**
 * `NODE_ENV` when the server started. Why: Vite's `runnerImport` sets `NODE_ENV` in this process, and
 * a `vite build` child that inherits it would build in development mode.
 */
const startNodeEnv = process.env.NODE_ENV;

const INSTRUCTIONS = [
	"Drives @ngrok/ebi, a React framework on Vite, for the app in the current directory.",
	"Call `routes` before you edit app/routes.ts, and `match` to find the route that renders a URL.",
	"Use `add_route` to add a page: it edits routes.ts and writes the module.",
	"Each ebi error has a stable code, such as EBI_ROUTE_NO_MODULE. Call `explain` with the code for its cause and its fix.",
	"Call `build` after a change. It runs `vite build` and returns each EBI_ code that the output names, and the client JavaScript size.",
].join("\n");

type Property = { type: "string"; description: string; enum?: string[]; pattern?: string };

type Tool = {
	name: string;
	description: string;
	inputSchema: { type: "object"; properties: Record<string, Property>; required?: string[] };
	/** Returns the tool's result. A result with `isError` reports a failed run, such as a failed build. */
	run: (input: Record<string, unknown>) => Promise<unknown>;
};

/** A failed run whose result is still data, such as a build that failed. */
class ToolFailureError extends Error {
	public readonly value: unknown;

	public constructor(value: unknown) {
		super("The tool failed.");
		this.name = "ToolFailureError";
		this.value = value;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value != null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

const EBI_CODE = /\bEBI_[A-Z_]+\b/gu;

/** The Vite child of a `build` in flight, so a shutdown can stop it. */
let buildChild: ChildProcess | undefined;

/** The app's client build directory, from its Vite config, or `build/client`. */
async function clientOutDir(): Promise<string> {
	try {
		const { resolveConfig } = await import("vite");
		const config = await resolveConfig({ logLevel: "silent" }, "build", "production", "production");
		const outDir = config.environments.client?.build.outDir;
		return path.resolve(config.root, outDir ?? "build/client");
	} catch {
		return path.resolve("build/client");
	}
}

/** Runs `vite build` in the cwd and returns what an agent needs from it: the error codes, the tail, and the JS size. */
async function build(): Promise<unknown> {
	// Why from the cwd: the app's own Vite builds it, as `vite build` would.
	const require = createRequire(path.resolve("package.json"));
	const vite = path.join(path.dirname(require.resolve("vite/package.json")), "bin/vite.js");
	const env = { ...process.env };
	if (startNodeEnv == null) {
		delete env.NODE_ENV;
	} else {
		env.NODE_ENV = startNodeEnv;
	}
	const child = spawn(process.execPath, [vite, "build"], {
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});
	buildChild = child;
	// Why two strings: a code at the start of a stderr line must not join the end of a stdout chunk.
	const streams = { stdout: "", stderr: "", all: "" };
	child.stdout.on("data", (chunk: Buffer) => {
		streams.stdout += chunk.toString();
		streams.all += chunk.toString();
	});
	child.stderr.on("data", (chunk: Buffer) => {
		streams.stderr += chunk.toString();
		streams.all += chunk.toString();
	});
	const exitCode = await new Promise<number>((resolve) => {
		child.on("error", (error) => {
			streams.all += `${String(error)}\n`;
			resolve(-1);
		});
		child.on("close", (code) => {
			resolve(code ?? 1);
		});
	});
	buildChild = undefined;
	const found = [
		...(streams.stdout.match(EBI_CODE) ?? []),
		...(streams.stderr.match(EBI_CODE) ?? []),
	];
	const codes = [...new Set(found)].filter((code) => isErrorCode(code));
	const outDir = exitCode === 0 ? await clientOutDir() : undefined;
	const result = {
		ok: exitCode === 0,
		exitCode,
		errors: codes.map((code) => ({ code, cause: errors[code].cause, fix: errors[code].fix })),
		clientJsGzipBytes: outDir != null && existsSync(outDir) ? clientJsBytes(outDir) : null,
		// Why the tail: the cause of a failed build is at the end, and the whole log would fill the context.
		output: streams.all.slice(-4000),
	};
	if (!result.ok) {
		throw new ToolFailureError(result);
	}
	return result;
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

/** Builds the tools. `routesFile` is the default routes file, from `ebi mcp --routes`. */
function createTools(routesFile: string): Tool[] {
	const routesOption = {
		routes: {
			type: "string",
			description: `The routes file, relative to the app root. Default: ${routesFile}.`,
		},
	} as const;
	const routesOf = (input: Record<string, unknown>) => text(input.routes) ?? routesFile;
	return [
		{
			name: "routes",
			description:
				"Lists each route of the app as JSON: id, path, kind (layout, server, or client), params, parent, prerender, and prefetch.",
			inputSchema: { type: "object", properties: { ...routesOption } },
			run: async (input) => routeManifest(await loadRoutes(routesOf(input))),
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
				const matches = await matchUrl(url, routesOf(input));
				if (matches == null) {
					throw new EbiError({ code: "EBI_NOT_FOUND", detail: url });
				}
				return matches;
			},
		},
		{
			name: "explain",
			description:
				"Returns the cause and the fix of an ebi error code, such as EBI_ROUTE_NO_MODULE.",
			inputSchema: {
				type: "object",
				properties: {
					code: { type: "string", description: "An error code that starts with EBI_." },
				},
				required: ["code"],
			},
			run: async (input) => {
				const code = text(input.code) ?? "";
				if (!isErrorCode(code)) {
					throw new ToolFailureError({ error: "unknown code", code, known: Object.keys(errors) });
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
					id: {
						type: "string",
						description:
							"A unique route id, such as `docs-page`. It is the segment's cache key and the default file name.",
						pattern: String.raw`^[A-Za-z][\w-]*$`,
					},
					path: {
						type: "string",
						description: "The URL pattern, such as /endpoints/:endpointId.",
						pattern: "^/",
					},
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
					routesFile: routesOf(input),
					moduleFile: text(input.module),
					parent: text(input.parent),
				});
				return { id: input.id, path: input.path, kind, files };
			},
		},
		{
			name: "build",
			description:
				"Runs `vite build` in the app root. Returns ok, each EBI_ error in the output with its fix, the gzip size of the client JavaScript, and the end of the log. A failed build is a tool error with the same fields.",
			inputSchema: { type: "object", properties: {} },
			run: build,
		},
	];
}

/** The first problem with a tool's arguments against its input schema, or `undefined`. */
function invalidInput(tool: Tool, input: Record<string, unknown>): string | undefined {
	for (const name of tool.inputSchema.required ?? []) {
		if (text(input[name]) == null || input[name] === "") {
			return `\`${name}\` is required and must be a string.`;
		}
	}
	for (const [name, property] of Object.entries(tool.inputSchema.properties)) {
		const problem = invalidValue(name, property, input[name]);
		if (problem != null) {
			return problem;
		}
	}
	return undefined;
}

/** The problem with one argument against its schema, or `undefined`. A missing optional argument is fine. */
function invalidValue(name: string, property: Property, value: unknown): string | undefined {
	if (value == null) {
		return undefined;
	}
	if (typeof value !== "string") {
		return `\`${name}\` must be a string.`;
	}
	if (property.enum != null && !property.enum.includes(value)) {
		return `\`${name}\` must be one of ${property.enum.join(", ")}.`;
	}
	if (property.pattern != null && !new RegExp(property.pattern, "u").test(value)) {
		return `\`${name}\` must match ${property.pattern}.`;
	}
	return undefined;
}

function toolResult({ value, isError }: { value: unknown; isError: boolean }): unknown {
	const content = [{ type: "text", text: JSON.stringify(value, null, 2) }];
	return isError ? { isError: true, content } : { content };
}

type Response = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: unknown };

function failure(id: string | number | null, code: number, message: string): Response {
	return { jsonrpc: "2.0", id, error: { code, message } };
}

/** A JSON-RPC server for one set of tools. */
function createServer(tools: Tool[]) {
	/** The answer to one tool call. A thrown `EbiError` becomes a tool error with its code and fix. */
	async function callTool(id: string | number, params: Record<string, unknown>): Promise<Response> {
		const tool = tools.find((candidate) => candidate.name === params.name);
		if (tool == null) {
			return failure(id, -32602, `Unknown tool: ${String(params.name)}`);
		}
		const input = isRecord(params.arguments) ? params.arguments : {};
		const invalid = invalidInput(tool, input);
		if (invalid != null) {
			return {
				jsonrpc: "2.0",
				id,
				result: toolResult({ value: { message: invalid }, isError: true }),
			};
		}
		try {
			return {
				jsonrpc: "2.0",
				id,
				result: toolResult({ value: await tool.run(input), isError: false }),
			};
		} catch (error) {
			let body: unknown = { message: String(error) };
			if (error instanceof ToolFailureError) {
				body = error.value;
			} else if (error instanceof EbiError) {
				body = { code: error.code, message: error.message, fix: error.fix };
			}
			return { jsonrpc: "2.0", id, result: toolResult({ value: body, isError: true }) };
		}
	}

	/** The response to one JSON-RPC message, or `undefined` for a notification. */
	async function dispatch(message: unknown): Promise<Response | undefined> {
		const id =
			isRecord(message) && (typeof message.id === "string" || typeof message.id === "number")
				? message.id
				: null;
		if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
			return failure(id, -32600, "Invalid request");
		}
		if (id == null) {
			return undefined;
		}
		const params = isRecord(message.params) ? message.params : {};
		const reply = (result: unknown): Response => ({ jsonrpc: "2.0", id, result });
		switch (message.method) {
			case "initialize": {
				const asked = text(params.protocolVersion);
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
				return callTool(id, params);
			}
			default: {
				return failure(id, -32601, `Method not found: ${message.method}`);
			}
		}
	}

	/** The answer to one line: a message, or a batch of them, which MCP 2025-03-26 allows. */
	async function respond(line: string): Promise<unknown> {
		let parsed: unknown;
		try {
			parsed = JSON.parse(line);
		} catch {
			return failure(null, -32700, "Parse error");
		}
		if (!Array.isArray(parsed)) {
			return dispatch(parsed);
		}
		if (parsed.length === 0) {
			return failure(null, -32600, "Invalid request");
		}
		const responses = (await Promise.all(parsed.map(async (item) => dispatch(item)))).filter(
			(response) => response != null,
		);
		return responses.length === 0 ? undefined : responses;
	}

	return { dispatch, respond };
}

/**
 * The response to one JSON-RPC message, or `undefined` for a notification. Tools read `app/routes.ts`
 * unless a call names another file.
 *
 * @example
 * await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
 */
export async function handle(message: unknown): Promise<unknown> {
	return createServer(createTools("app/routes.ts")).dispatch(message);
}

/**
 * Serves MCP on stdin and stdout, one JSON-RPC message for each line, until stdin ends.
 *
 * @example
 * await serveMcp({ routes: "app/routes.ts" });
 */
export async function serveMcp({ routes }: { routes: string }): Promise<void> {
	const server = createServer(createTools(routes));
	// Why: a route module or a Vite plugin that logs would put a line that is not JSON-RPC on the
	// protocol stream. Each other write to stdout goes to stderr.
	const protocol = process.stdout.write.bind(process.stdout);
	process.stdout.write = process.stderr.write.bind(process.stderr);
	// Why: a client stops the server with a signal, and the Vite child must not outlive it.
	const stop = (signal: NodeJS.Signals) => {
		buildChild?.kill();
		process.kill(process.pid, signal);
	};
	process.once("SIGTERM", stop);
	process.once("SIGINT", stop);
	// Why a queue only for tool calls: a tool writes files, so calls run in order, but a ping must get
	// its answer while a build runs.
	let tools = Promise.resolve();
	const lines = createInterface({ input: process.stdin });
	for await (const line of lines) {
		if (line.trim() !== "") {
			const answer = async () => {
				const response = await server.respond(line);
				if (response != null) {
					protocol(`${JSON.stringify(response)}\n`);
				}
			};
			if (line.includes('"tools/call"')) {
				tools = tools.then(answer);
			} else {
				void answer();
			}
		}
	}
	await tools;
	buildChild?.kill();
}
