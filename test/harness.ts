// Builds a fixture app and serves it, for `test/fixtures.ts` and `test/bench.ts`. The server sends a
// file of the client build when one matches, as a CDN does, and else calls the app's handler. A
// Next.js baseline runs on `next start` instead.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

export const fixturesDirectory = join(import.meta.dirname, "fixtures");

function isNext(name: string): boolean {
	return existsSync(join(fixturesDirectory, name, "next.config.mjs"));
}

/** Builds a fixture with the built package. Run `pnpm run build` first. */
export async function buildFixture(name: string): Promise<void> {
	// A React Router or Next.js baseline builds with its own CLI, which sets up its entry files.
	const isReactRouter = existsSync(join(fixturesDirectory, name, "react-router.config.js"));
	if (isReactRouter || isNext(name)) {
		const cli = isReactRouter ? "react-router" : "next";
		execFileSync(cli, ["build", join(fixturesDirectory, name)], {
			stdio: ["ignore", "ignore", "inherit"],
			env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
		});
		return;
	}
	// Why not at the top: `test/serve.ts` loads this file in each server that it starts. Vite and its
	// native bundler add 23 MB and 6 threads to a process that only serves.
	const { createBuilder } = await import("vite");
	const builder = await createBuilder({ root: join(fixturesDirectory, name), logLevel: "warn" });
	await builder.buildApp();
}

const contentTypes: Record<string, string> = {
	".html": "text/html;charset=utf-8",
	".js": "text/javascript;charset=utf-8",
	".css": "text/css;charset=utf-8",
	".rsc": "text/x-component;charset=utf-8",
	".xml": "application/xml;charset=utf-8",
};

/** The file of the client build for a pathname: the file itself, or its directory's `index.html`. */
function staticFile(clientDirectory: string, pathname: string): string | undefined {
	const candidates = [
		join(clientDirectory, pathname),
		join(clientDirectory, pathname, "index.html"),
	];
	return candidates.find(
		(file) => file.startsWith(clientDirectory) && existsSync(file) && statSync(file).isFile(),
	);
}

function toRequest(message: IncomingMessage, origin: string): Request {
	const headers = new Headers();
	for (const [name, value] of Object.entries(message.headers)) {
		for (const item of Array.isArray(value) ? value : [value]) {
			if (item != null) {
				headers.append(name, item);
			}
		}
	}
	const method = message.method ?? "GET";
	const hasBody = method !== "GET" && method !== "HEAD";
	return new Request(new URL(message.url ?? "/", origin), {
		method,
		headers,
		...(hasBody && { body: Readable.toWeb(message) as ReadableStream<Uint8Array>, duplex: "half" }),
	});
}

async function send(response: Response, out: ServerResponse): Promise<void> {
	// Why apart: `Object.fromEntries` keeps only the last of several `Set-Cookie` headers.
	const headers: Record<string, string | string[]> = Object.fromEntries(response.headers);
	const cookies = response.headers.getSetCookie();
	if (cookies.length > 0) {
		headers["set-cookie"] = cookies;
	}
	out.writeHead(response.status, headers);
	if (response.body == null) {
		out.end();
		return;
	}
	for await (const chunk of response.body) {
		out.write(chunk);
	}
	out.end();
}

type FetchHandler = (request: Request, context?: { nonce: string }) => Promise<Response>;

/**
 * The response with a policy that allows a stylesheet only with the nonce. Why: a host with a strict
 * policy gives each request a nonce, and a test asks for one with the `x-test-nonce` header.
 */
function withStylePolicy(response: Response, nonce: string): Response {
	const headers = new Headers(response.headers);
	headers.set("content-security-policy", `style-src 'nonce-${nonce}'`);
	return new Response(response.body, { status: response.status, headers });
}

/** The request handler of a server build: a default export with `fetch` (ebi, TanStack Start), else a React Router build. */
async function handlerOf(file: string): Promise<FetchHandler> {
	const build: { default?: { fetch: FetchHandler } } = await import(pathToFileURL(file).href);
	if (build.default != null) {
		const ebiEntry = build.default;
		return async (request, context) => ebiEntry.fetch(request, context);
	}
	const { createRequestHandler } = await import("react-router");
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a React Router server build module is its `ServerBuild`.
	const handle = createRequestHandler(
		build as unknown as Parameters<typeof createRequestHandler>[0],
		"production",
	);
	return async (request) => handle(request);
}

/** Serves a built fixture on a free port in this process, and resolves with its URL. */
export async function listen(name: string, port = 0): Promise<string> {
	const root = join(fixturesDirectory, name, "build");
	const clientDirectory = join(root, "client");
	// Why the names: ebi's rsc handler is in `server/rsc/`, and TanStack Start names its entry `server.js`.
	const entry = [join("rsc", "index.js"), "index.js", "server.js"]
		.map((file) => join(root, "server", file))
		.find((file) => existsSync(file));
	const fetchHandler = await handlerOf(entry ?? join(root, "server", "index.js"));
	const server = createServer((message, out) => {
		const origin = `http://${message.headers.host ?? "localhost"}`;
		const pathname = new URL(message.url ?? "/", origin).pathname;
		const file = message.method === "GET" ? staticFile(clientDirectory, pathname) : undefined;
		if (file != null) {
			out.writeHead(200, {
				"content-type": contentTypes[extname(file)] ?? "application/octet-stream",
				"x-static": "1",
			});
			out.end(readFileSync(file));
			return;
		}
		const nonce = message.headers["x-test-nonce"];
		fetchHandler(toRequest(message, origin), typeof nonce === "string" ? { nonce } : undefined)
			.then(async (response) =>
				send(typeof nonce === "string" ? withStylePolicy(response, nonce) : response, out),
			)
			.catch((error: unknown) => {
				out.writeHead(500);
				out.end(String(error));
			});
	});
	await new Promise<void>((resolve) => {
		server.listen(port, "127.0.0.1", resolve);
	});
	const address = server.address() as AddressInfo;
	return `http://127.0.0.1:${address.port}`;
}

/** A process and each process under it. Why the children: `next start` serves from a worker process. */
function processTree(pid: number): number[] {
	const children = readdirSync(`/proc/${String(pid)}/task`).flatMap((task) =>
		readFileSync(`/proc/${String(pid)}/task/${task}/children`, "utf8")
			.split(" ")
			.filter(Boolean)
			.map(Number),
	);
	return [pid, ...children.flatMap((child) => processTree(child))];
}

/** The CPU time, in ms, of a process and its children, read from `/proc`. `NaN` where there is no `/proc`. */
export function cpuMs(pid: number): number {
	try {
		let ms = 0;
		for (const id of processTree(pid)) {
			// Fields 14 and 15 of `stat`, after the command name in parentheses: user and system time in ticks of 10 ms.
			const stat = readFileSync(`/proc/${String(id)}/stat`, "utf8");
			const [utime = 0, stime = 0] = stat
				.slice(stat.lastIndexOf(")") + 2)
				.split(" ")
				.slice(11, 13)
				.map(Number);
			ms += (utime + stime) * 10;
		}
		return ms;
	} catch {
		return Number.NaN;
	}
}

/** The CPU ids of a list such as `"0-3,6"`. */
function cpuList(list: string): number[] {
	return list.split(",").flatMap((range) => {
		const [first = 0, last = first] = range.split("-").map(Number);
		return Array.from({ length: last - first + 1 }, (_, index) => first + index);
	});
}

/**
 * Of the CPUs that this process may use, the threads of the first one's core, and the other CPUs.
 * `undefined` when only one core is allowed, or with no `/proc` or `/sys`. Why a whole core: the two
 * threads of one core share it, so a server on one thread runs slower while the load generator runs
 * on the other thread. Why the allowed list: under `taskset` or a cpuset, CPU 0 can be outside it.
 */
export function splitCores(): { server: string; client: string } | undefined {
	try {
		const allowed = cpuList(
			/^Cpus_allowed_list:\s+(?<list>\S+)$/mu.exec(readFileSync("/proc/self/status", "utf8"))
				?.groups?.list ?? "",
		);
		const first = allowed[0];
		if (first == null) {
			return undefined;
		}
		const siblings = cpuList(
			readFileSync(
				`/sys/devices/system/cpu/cpu${String(first)}/topology/thread_siblings_list`,
				"utf8",
			).trim(),
		);
		const server = allowed.filter((cpu) => siblings.includes(cpu));
		const client = allowed.filter((cpu) => !siblings.includes(cpu));
		return client.length === 0 ? undefined : { server: server.join(","), client: client.join(",") };
	} catch {
		return undefined;
	}
}

/** Runs each thread of a process and its children on the given CPUs, such as `"0-1"`. */
export function pinToCpus(pid: number, cpus: string): void {
	for (const id of processTree(pid)) {
		execFileSync("taskset", ["--all-tasks", "--cpu-list", "--pid", cpus, String(id)], {
			stdio: "ignore",
		});
	}
}

/** The resident memory, in MB, of a process and its children, read from `/proc`. `NaN` where there is no `/proc`. */
export function rssMB(pid: number): number {
	try {
		let kB = 0;
		for (const id of processTree(pid)) {
			const status = readFileSync(`/proc/${String(id)}/status`, "utf8");
			kB += Number(/^VmRSS:\s+(?<kB>\d+) kB$/mu.exec(status)?.groups?.kB ?? 0);
		}
		return kB / 1024;
	} catch {
		return Number.NaN;
	}
}

/**
 * How a server process started: its arguments after the Node binary, with paths relative to the
 * repository, then its `NODE_OPTIONS`. Why: one V8 flag moves ebi's server CPU by about 10%, so a
 * report must show the entry and the flags of each server. Empty where there is no `/proc`.
 */
export function startCommand(pid: number): string {
	try {
		const read = (file: string): string[] =>
			readFileSync(`/proc/${String(pid)}/${file}`, "utf8")
				.split("\0")
				.filter(Boolean);
		const repository = `${join(import.meta.dirname, "..")}/`;
		const options = read("environ")
			.find((variable) => variable.startsWith("NODE_OPTIONS="))
			?.slice("NODE_OPTIONS=".length)
			.trim();
		// Why the length check: Next.js writes its process title over its arguments, so its one argument
		// is that title. Its flags on the command line do not show; its `NODE_OPTIONS` do.
		const argv = read("cmdline").map((argument) => argument.trim());
		return [
			...(argv.length > 1 ? argv.slice(1) : argv).map((argument) =>
				argument.replaceAll(repository, ""),
			),
			...(options == null || options === "" ? [] : [`NODE_OPTIONS="${options}"`]),
		].join(" ");
	} catch {
		return "";
	}
}

/** A fixture server: its URL, its process id, and a function that stops it. */
export type Served = { url: string; pid: number; close: () => void };

/** Starts the server entry that `@ngrok/app-server` built, on a free port, and resolves with its URL. */
async function serveWithAppServer(name: string): Promise<Served> {
	const entry = join(fixturesDirectory, name, "build", "server", "app-server.js");
	const child = spawn(process.execPath, [entry], {
		env: { ...process.env, PORT: "0", NODE_ENV: "production" },
		stdio: ["ignore", "pipe", "inherit"],
	});
	const url = await new Promise<string>((resolve, reject) => {
		let buffered = "";
		child.stdout.setEncoding("utf8");
		const onData = (chunk: string): void => {
			buffered += chunk;
			const listening = /"app_server\.urls":\["(?<url>[^"]+)"/u.exec(buffered)?.groups?.url;
			if (listening != null) {
				// Why: app-server writes a log line for each request. A string that grows with each line,
				// and a match on all of it, cost the bench CPU and memory. With no `data` listener, the
				// stream stays in flowing mode, and Node discards each chunk.
				child.stdout.off("data", onData);
				buffered = "";
				resolve(listening.replace(/\/$/u, "").replace("localhost", "127.0.0.1"));
			}
		};
		child.stdout.on("data", onData);
		child.once("exit", (code) => {
			reject(new Error(`the ${name} app-server exited with ${String(code)}`));
		});
	});
	return {
		url,
		pid: child.pid ?? 0,
		close: () => {
			child.kill();
		},
	};
}

/** A dev server of `app-server start`: its URL and a function that stops it. */
export type DevServer = { url: string; close: () => Promise<void> };

const appServerCli = join(
	fileURLToPath(new URL(".", import.meta.resolve("@ngrok/app-server"))),
	"cli.js",
);

/** How long `startDev` waits for the server to listen. A cold start takes about 2 s. */
const DEV_START_TIMEOUT_MS = 60_000;

/**
 * Runs `app-server start` in `root`, as an app's `dev` script does, and resolves once the server
 * listens. Why port 0 and a preload: the server binds a free port itself and reports it, so the
 * test never reaches another process on a port that it picked first.
 */
export async function startDev(root: string, env: Record<string, string> = {}): Promise<DevServer> {
	const child = spawn(
		process.execPath,
		["--import", fileURLToPath(new URL("report-port.ts", import.meta.url)), appServerCli, "start"],
		{
			cwd: root,
			env: { ...process.env, NODE_ENV: "development", PORT: "0", HOST: "127.0.0.1", ...env },
			// Why no stdout: it has an access-log line for each request.
			stdio: ["ignore", "ignore", "inherit", "ipc"],
		},
	);
	const running = (): boolean => child.exitCode == null && child.signalCode == null;
	const close = async (): Promise<void> => {
		if (running()) {
			const exited = once(child, "exit");
			child.kill("SIGTERM");
			await exited;
		}
	};
	try {
		const port = await new Promise<number>((resolve, reject) => {
			const timer = setTimeout(() => {
				reject(
					new Error(`app-server start in ${root} did not listen in ${DEV_START_TIMEOUT_MS} ms`),
				);
			}, DEV_START_TIMEOUT_MS);
			child.once("message", (message: { port: number }) => {
				clearTimeout(timer);
				resolve(message.port);
			});
			child.once("exit", (code) => {
				clearTimeout(timer);
				reject(new Error(`app-server start in ${root} exited with ${String(code)}`));
			});
		});
		child.disconnect();
		return { url: `http://127.0.0.1:${port}`, close };
	} catch (error) {
		await close();
		throw error;
	}
}

/** Starts `next start` for a built Next.js fixture, and resolves with its URL once it is ready. */
async function serveWithNext(name: string): Promise<Served> {
	// Why port 0: Next binds a free port itself, so no other server can take it first.
	const child = spawn(
		"next",
		["start", join(fixturesDirectory, name), "-p", "0", "-H", "127.0.0.1"],
		{
			env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
			stdio: ["ignore", "pipe", "inherit"],
		},
	);
	const url = await new Promise<string>((resolve, reject) => {
		let buffered = "";
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			buffered += chunk;
			const local = /Local:\s+(?<url>http:\/\/\S+)/u.exec(buffered)?.groups?.url;
			if (local != null && buffered.includes("Ready")) {
				resolve(local);
			}
		});
		child.once("exit", (code) => {
			reject(new Error(`next start for ${name} exited with ${String(code)}`));
		});
	});
	return {
		url,
		pid: child.pid ?? 0,
		close: () => {
			child.kill();
		},
	};
}

/**
 * Serves a built fixture in a child process. Why a process for each: plugin-rsc keeps its module
 * loader on `globalThis`, so two server builds in one process would load each other's modules.
 */
export async function serveFixture(name: string): Promise<Served> {
	const vercel = existsSync(join(fixturesDirectory, name, ".vercel", "output", "config.json"));
	if (!vercel && existsSync(join(fixturesDirectory, name, "build", "server", "app-server.js"))) {
		return serveWithAppServer(name);
	}
	if (isNext(name)) {
		return serveWithNext(name);
	}
	const script = vercel ? "serve-vercel.ts" : "serve.ts";
	const child = spawn(process.execPath, [join(import.meta.dirname, script), name], {
		stdio: ["ignore", "pipe", "inherit"],
	});
	const url = await new Promise<string>((resolve, reject) => {
		child.stdout.setEncoding("utf8");
		child.stdout.once("data", (line: string) => {
			resolve(line.trim());
		});
		child.once("exit", (code) => {
			reject(new Error(`the ${name} server exited with ${String(code)}`));
		});
	});
	return {
		url,
		pid: child.pid ?? 0,
		close: () => {
			child.kill();
		},
	};
}
