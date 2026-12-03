// `ebi mcp`: a Model Context Protocol server on stdio, so an agent can drive the CLI with typed tools.
//
// Why no MCP SDK: the SDK adds about 8 MB and zod to every app that installs ebi. This server needs
// stdio and four JSON-RPC methods (`initialize`, `ping`, `tools/list`, `tools/call`), which fit here.
//
// Why a worker process for each job that runs app code: a routes file or a Vite config can write to
// file descriptor 1, which is the protocol stream. See `mcp-worker.ts`.

import { fork, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";
import { gzipSync } from "node:zlib";

import packageJson from "../../package.json" with { type: "json" };
import { errors, isErrorCode } from "../core/errors.js";
import { answerJob } from "./mcp-worker.js";
import type { Job, JobResult } from "./mcp-worker.js";

/** The protocol versions this server speaks, newest first. */
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** The one version that allows a batch of messages on one line. */
const BATCH_VERSION = "2025-03-26";

const INSTRUCTIONS = [
	"Drives @ngrok/ebi, a React framework on Vite, for the app in the current directory.",
	"Call `routes` before you edit app/routes.ts, and `match` to find the route that renders a URL.",
	"Use `add_route` to add a page: it edits routes.ts and writes the module.",
	"Each ebi error has a stable code, such as EBI_ROUTE_NO_MODULE. Call `explain` with the code for its cause and its fix.",
	"Call `build` after a change. It runs `vite build` and returns each EBI_ code that the output names, and the client JavaScript size.",
].join("\n");

/** The most characters of build output that a `build` result keeps. */
const LOG_TAIL = 4000;

type Property = { type: "string"; description: string; enum?: string[]; pattern?: string };

type Tool = {
	name: string;
	description: string;
	inputSchema: { type: "object"; properties: Record<string, Property>; required?: string[] };
	run: (input: Record<string, string>) => Promise<unknown>;
};

/** A failed run whose result is still data, such as a failed build. */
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

/** What the server runs outside its own process: app code and the Vite build. */
type Effects = {
	runJob: (job: Job) => Promise<JobResult>;
	build: () => Promise<unknown>;
};

async function viaJob(effects: Effects, job: Job): Promise<unknown> {
	const result = await effects.runJob(job);
	if ("error" in result) {
		throw new ToolFailureError(result.error);
	}
	return result.ok;
}

const EBI_CODE = /\bEBI_[A-Z_]+\b/gu;

/** The child processes in flight, so a shutdown can stop them. */
const children = new Set<ChildProcess>();

/** The `NODE_ENV` that the server started with, for each child. */
function childEnv(): NodeJS.ProcessEnv {
	return { ...process.env };
}

/** Runs one job in a worker whose stdout is the server's stderr. */
async function forkJob(job: Job): Promise<JobResult> {
	const worker = fork(new URL("mcp-worker.js", import.meta.url), [], {
		env: childEnv(),
		stdio: ["ignore", 2, 2, "ipc"],
	});
	children.add(worker);
	try {
		return await new Promise<JobResult>((resolve) => {
			let answered = false;
			worker.once("message", (result: JobResult) => {
				answered = true;
				resolve(result);
			});
			worker.once("error", (error) => {
				resolve({ error: { message: String(error) } });
			});
			worker.once("exit", (code, signal) => {
				if (!answered) {
					resolve({ error: { message: `The worker stopped (${signal ?? code ?? "unknown"}).` } });
				}
			});
			worker.send(job);
		});
	} finally {
		children.delete(worker);
	}
}

/** Collects one output stream: the error codes in each full line, and nothing else. */
function codeScanner(codes: Set<string>) {
	let partial = "";
	const scan = (line: string) => {
		for (const code of stripVTControlCharacters(line).match(EBI_CODE) ?? []) {
			codes.add(code);
		}
	};
	return {
		push(chunk: string) {
			const lines = (partial + chunk).split("\n");
			partial = lines.pop() ?? "";
			for (const line of lines) {
				scan(line);
			}
		},
		end() {
			scan(partial);
		},
	};
}

/** Runs `vite build` in the cwd and returns the error codes, the log tail, and the JS size. */
async function viteBuild(runJob: Effects["runJob"]): Promise<unknown> {
	// Why from the cwd: the app's own Vite builds it, as `vite build` would.
	const require = createRequire(path.resolve("package.json"));
	const vite = path.join(path.dirname(require.resolve("vite/package.json")), "bin/vite.js");
	const child = spawn(process.execPath, [vite, "build"], {
		env: childEnv(),
		stdio: ["ignore", "pipe", "pipe"],
	});
	children.add(child);
	const codes = new Set<string>();
	// Why one scanner for each stream: a code at the start of a stderr line must not join a stdout chunk.
	const out = codeScanner(codes);
	const err = codeScanner(codes);
	let tail = "";
	const keep = (chunk: string) => {
		tail = (tail + chunk).slice(-LOG_TAIL);
	};
	child.stdout.on("data", (chunk: Buffer) => {
		out.push(chunk.toString());
		keep(chunk.toString());
	});
	child.stderr.on("data", (chunk: Buffer) => {
		err.push(chunk.toString());
		keep(chunk.toString());
	});
	const exitCode = await new Promise<number>((resolve) => {
		child.on("error", (error) => {
			keep(`${String(error)}\n`);
			resolve(-1);
		});
		child.on("close", (code) => {
			resolve(code ?? 1);
		});
	});
	children.delete(child);
	out.end();
	err.end();
	let clientJsGzipBytes: number | null = null;
	if (exitCode === 0) {
		const outDir = await runJob({ op: "client_out_dir" });
		const directory = "ok" in outDir && typeof outDir.ok === "string" ? outDir.ok : undefined;
		clientJsGzipBytes =
			directory != null && existsSync(directory) ? clientJsBytes(directory) : null;
	}
	const known = [...codes].filter((code) => isErrorCode(code));
	const result = {
		ok: exitCode === 0,
		exitCode,
		errors: known.map((code) => ({ code, cause: errors[code].cause, fix: errors[code].fix })),
		clientJsGzipBytes,
		// Why the tail: the cause of a failed build is at the end, and the whole log would fill the context.
		output: tail,
	};
	if (!result.ok) {
		throw new ToolFailureError(result);
	}
	return result;
}

/** The gzip size of each `.js` and `.mjs` file under a directory, summed. */
function clientJsBytes(directory: string): number {
	let total = 0;
	for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
		if (entry.isFile() && /\.m?js$/u.test(entry.name)) {
			total += gzipSync(readFileSync(path.join(entry.parentPath, entry.name))).length;
		}
	}
	return total;
}

/** Builds the tools. `routesFile` is the default routes file, from `ebi mcp --routes`. */
function createTools(routesFile: string, effects: Effects): Tool[] {
	const routesOption = {
		routes: {
			type: "string",
			description: `The routes file, relative to the app root. Default: ${routesFile}.`,
		},
	} as const;
	return [
		{
			name: "routes",
			description:
				"Lists each route of the app as JSON: id, path, kind (layout, server, or client), params, parent, prerender, and prefetch.",
			inputSchema: { type: "object", properties: { ...routesOption } },
			run: async (input) => viaJob(effects, { op: "routes", routes: input.routes ?? routesFile }),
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
			run: async (input) =>
				viaJob(effects, { op: "match", url: input.url ?? "", routes: input.routes ?? routesFile }),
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
				const code = input.code ?? "";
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
						pattern: String.raw`^[\w-]+$`,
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
			run: async (input) =>
				viaJob(effects, {
					op: "add_route",
					id: input.id ?? "",
					path: input.path ?? "",
					kind: input.kind === "client" ? "client" : "server",
					routes: input.routes ?? routesFile,
					module: input.module,
					parent: input.parent,
				}),
		},
		{
			name: "build",
			description:
				"Runs `vite build` in the app root. Returns ok, each EBI_ error in the output with its fix, the gzip size of the client JavaScript, and the end of the log. A failed build is a tool error with the same fields.",
			inputSchema: { type: "object", properties: {} },
			run: effects.build,
		},
	];
}

/** The arguments as strings, or the first problem with them against the tool's input schema. */
function parseInput(
	tool: Tool,
	input: Record<string, unknown>,
): { input: Record<string, string> } | { problem: string } {
	const parsed: Record<string, string> = {};
	for (const [name, value] of Object.entries(input)) {
		const property = tool.inputSchema.properties[name];
		const problem = invalidValue(name, property, value);
		if (problem != null) {
			return { problem };
		}
		if (typeof value === "string") {
			parsed[name] = value;
		}
	}
	for (const name of tool.inputSchema.required ?? []) {
		if (parsed[name] == null || parsed[name] === "") {
			return { problem: `\`${name}\` is required.` };
		}
	}
	return { input: parsed };
}

/** The problem with one argument against its schema, or `undefined`. */
function invalidValue(
	name: string,
	property: Property | undefined,
	value: unknown,
): string | undefined {
	if (property == null) {
		return `\`${name}\` is not an argument of this tool.`;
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

type Id = string | number;
type Response = { jsonrpc: "2.0"; id: Id | null; result?: unknown; error?: unknown };

function failure(id: Id | null, code: number, message: string): Response {
	return { jsonrpc: "2.0", id, error: { code, message } };
}

/** The id of a request: absent for a notification, else a string or an integer, else invalid. */
function idOf(message: Record<string, unknown>): { id: Id | undefined } | { invalid: true } {
	if (!Object.hasOwn(message, "id")) {
		return { id: undefined };
	}
	const { id } = message;
	if (typeof id === "string" || (typeof id === "number" && Number.isInteger(id))) {
		return { id };
	}
	return { invalid: true };
}

/** A JSON-RPC server for one set of tools. */
function createServer(tools: Tool[]) {
	let version: string | undefined;
	let closed = false;
	// Why a queue: a tool writes files or the build directory, so tool calls run one at a time. A ping
	// does not wait in it.
	let queue: Promise<unknown> = Promise.resolve();

	async function runTool(tool: Tool, input: Record<string, string>): Promise<unknown> {
		const run = queue.then(async () => {
			if (closed) {
				throw new ToolFailureError({ message: "The server is shutting down." });
			}
			return tool.run(input);
		});
		queue = run.catch(() => undefined);
		return run;
	}

	/** The answer to one tool call. A framework error becomes a tool error with its code and fix. */
	async function callTool(id: Id, params: Record<string, unknown>): Promise<Response> {
		if (typeof params.name !== "string") {
			return failure(id, -32602, "`name` must be a string.");
		}
		const tool = tools.find((candidate) => candidate.name === params.name);
		if (tool == null) {
			return failure(id, -32602, `Unknown tool: ${params.name}`);
		}
		if (params.arguments != null && !isRecord(params.arguments)) {
			return failure(id, -32602, "`arguments` must be an object.");
		}
		const parsed = parseInput(tool, params.arguments ?? {});
		if ("problem" in parsed) {
			return {
				jsonrpc: "2.0",
				id,
				result: toolResult({ value: { message: parsed.problem }, isError: true }),
			};
		}
		try {
			const value = await runTool(tool, parsed.input);
			return { jsonrpc: "2.0", id, result: toolResult({ value, isError: false }) };
		} catch (error) {
			const value = error instanceof ToolFailureError ? error.value : { message: String(error) };
			return { jsonrpc: "2.0", id, result: toolResult({ value, isError: true }) };
		}
	}

	/** The response to one JSON-RPC message, or `undefined` for a notification. */
	async function dispatch(
		message: unknown,
		{ inBatch }: { inBatch: boolean },
	): Promise<Response | undefined> {
		if (!isRecord(message)) {
			return failure(null, -32600, "Invalid request");
		}
		const parsedId = idOf(message);
		if ("invalid" in parsedId || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
			return failure("id" in parsedId ? (parsedId.id ?? null) : null, -32600, "Invalid request");
		}
		const { id } = parsedId;
		if (id == null) {
			return undefined;
		}
		const params = isRecord(message.params) ? message.params : {};
		const reply = (result: unknown): Response => ({ jsonrpc: "2.0", id, result });
		switch (message.method) {
			case "initialize": {
				if (inBatch) {
					return failure(id, -32600, "`initialize` cannot be in a batch.");
				}
				const asked =
					typeof params.protocolVersion === "string" ? params.protocolVersion : undefined;
				version = asked != null && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
				return reply({
					protocolVersion: version,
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

	/** The answer to one line: a message, or a batch when the client negotiated 2025-03-26. */
	async function respond(line: string): Promise<unknown> {
		let parsed: unknown;
		try {
			parsed = JSON.parse(line);
		} catch {
			return failure(null, -32700, "Parse error");
		}
		if (!Array.isArray(parsed)) {
			return dispatch(parsed, { inBatch: false });
		}
		if (version !== BATCH_VERSION || parsed.length === 0) {
			return failure(null, -32600, "Invalid request: this protocol version has no batches.");
		}
		const responses = (
			await Promise.all(parsed.map(async (item) => dispatch(item, { inBatch: true })))
		).filter((response) => response != null);
		return responses.length === 0 ? undefined : responses;
	}

	/** Refuses each queued tool call, and resolves once the call in flight ends. */
	async function close(): Promise<void> {
		closed = true;
		await queue;
	}

	return { dispatch, respond, close };
}

/** Runs jobs in this process: for tests, where app code may write to stdout. */
const inProcess: Effects = {
	runJob: answerJob,
	build: async () => viteBuild(answerJob),
};

/**
 * The response to one JSON-RPC message, or `undefined` for a notification. Tools read `app/routes.ts`
 * unless a call names another file. Jobs run in this process.
 *
 * @example
 * await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
 */
export async function handle(message: unknown): Promise<unknown> {
	return createServer(createTools("app/routes.ts", inProcess)).dispatch(message, {
		inBatch: false,
	});
}

function stopChildren(): void {
	for (const child of children) {
		child.kill();
	}
}

/**
 * Serves MCP on stdin and stdout, one JSON-RPC message for each line, until stdin ends.
 *
 * @example
 * await serveMcp({ routes: "app/routes.ts" });
 */
export async function serveMcp({ routes }: { routes: string }): Promise<void> {
	const effects: Effects = { runJob: forkJob, build: async () => viteBuild(forkJob) };
	const server = createServer(createTools(routes, effects));
	// Why: a Vite plugin in this process that logs would put a line that is not JSON-RPC on the
	// protocol stream. App code runs in a worker, whose stdout is this process's stderr.
	const protocol = process.stdout.write.bind(process.stdout);
	process.stdout.write = process.stderr.write.bind(process.stderr);
	// Why: a client stops the server with a signal, and no child may outlive it.
	const stop = (signal: NodeJS.Signals) => {
		stopChildren();
		process.kill(process.pid, signal);
	};
	process.once("SIGTERM", stop);
	process.once("SIGINT", stop);
	const answer = async (line: string) => {
		const response = await server.respond(line);
		if (response != null) {
			protocol(`${JSON.stringify(response)}\n`);
		}
	};
	const lines = createInterface({ input: process.stdin });
	for await (const line of lines) {
		if (line.trim() !== "") {
			void answer(line);
		}
	}
	// Why stop first: the client went away, so the build in flight and the queued calls are not needed.
	const closing = server.close();
	stopChildren();
	await closing;
}
