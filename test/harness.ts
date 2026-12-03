// Builds a fixture app and serves it, for `test/fixtures.ts` and `test/bench.ts`. The server sends a
// file of the client build when one matches, as a CDN does, and else calls the app's handler. A
// Next.js baseline runs on `next start` instead.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createBuilder } from "vite";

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
	const builder = await createBuilder({ root: join(fixturesDirectory, name), logLevel: "warn" });
	await builder.buildApp();
}

const contentTypes: Record<string, string> = {
	".html": "text/html;charset=utf-8",
	".js": "text/javascript;charset=utf-8",
	".css": "text/css;charset=utf-8",
	".rsc": "text/x-component;charset=utf-8",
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

type FetchHandler = (request: Request) => Promise<Response>;

/** The request handler of a server build: a default export with `fetch` (ebi, TanStack Start), else a React Router build. */
async function handlerOf(file: string): Promise<FetchHandler> {
	const build: { default?: { fetch: FetchHandler } } = await import(pathToFileURL(file).href);
	if (build.default != null) {
		const ebiEntry = build.default;
		return async (request) => ebiEntry.fetch(request);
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
		fetchHandler(toRequest(message, origin))
			.then(async (response) => send(response, out))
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
		child.stdout.on("data", (chunk: string) => {
			buffered += chunk;
			const listening = /"app_server\.urls":\["(?<url>[^"]+)"/u.exec(buffered)?.groups?.url;
			if (listening != null) {
				resolve(listening.replace(/\/$/u, "").replace("localhost", "127.0.0.1"));
			}
		});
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

/** A TCP port that no server uses now. */
async function freePort(): Promise<number> {
	const probe = createTcpServer();
	await new Promise<void>((resolve) => {
		probe.listen(0, "127.0.0.1", resolve);
	});
	const { port } = probe.address() as AddressInfo;
	await new Promise((resolve) => {
		probe.close(resolve);
	});
	return port;
}

/** Whether a TCP connection to `port` opens. */
async function accepts(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect(port, "127.0.0.1");
		socket.once("connect", () => {
			socket.destroy();
			resolve(true);
		});
		socket.once("error", () => {
			resolve(false);
		});
	});
}

/**
 * Runs `app-server start` in `root`, as an app's `dev` script does, and resolves once the server
 * accepts connections. Why a port from the test: the fixtures log only warnings, so the CLI prints
 * no URL.
 */
export async function startDev(root: string, env: Record<string, string> = {}): Promise<DevServer> {
	const port = await freePort();
	const child = spawn(process.execPath, [appServerCli, "start"], {
		cwd: root,
		env: { ...process.env, NODE_ENV: "development", PORT: String(port), HOST: "127.0.0.1", ...env },
		// Why no stdout: it has an access-log line for each request.
		stdio: ["ignore", "ignore", "inherit"],
	});
	const running = (): boolean => child.exitCode == null && child.signalCode == null;
	while (!(await accepts(port))) {
		if (!running()) {
			throw new Error(`app-server start in ${root} exited with ${String(child.exitCode)}`);
		}
		await new Promise((resolve) => {
			setTimeout(resolve, 5);
		});
	}
	return {
		url: `http://127.0.0.1:${port}`,
		close: async () => {
			if (running()) {
				const exited = once(child, "exit");
				child.kill("SIGTERM");
				await exited;
			}
		},
	};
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
