// Builds a fixture app and serves it, for `test/fixtures.ts` and `test/bench.ts`. The server sends a
// file of the client build when one matches, as a CDN does, and else calls the ebi handler.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";

import { createBuilder } from "vite";

export const fixturesDirectory = join(import.meta.dirname, "fixtures");

/** Builds a fixture with the built package. Run `pnpm run build` first. */
export async function buildFixture(name: string): Promise<void> {
	// A React Router baseline builds with its own CLI, which sets up its entry files.
	if (existsSync(join(fixturesDirectory, name, "react-router.config.js"))) {
		execFileSync("react-router", ["build", join(fixturesDirectory, name)], {
			stdio: ["ignore", "ignore", "inherit"],
			env: { ...process.env, NODE_ENV: "production" },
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
	out.writeHead(response.status, Object.fromEntries(response.headers));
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

/** The request handler of a server build: ebi's default export, else a React Router build. */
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
	const fetchHandler = await handlerOf(join(root, "server", "index.js"));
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

export type Served = { url: string; close: () => void };

/** Starts the server entry that `@ngrok/app-server` built, on a free port, and resolves with its URL. */
async function serveWithAppServer(name: string): Promise<Served> {
	const entry = join(fixturesDirectory, name, "build", "server", "ssr", "app-server.js");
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
	if (existsSync(join(fixturesDirectory, name, "build", "server", "ssr", "app-server.js"))) {
		return serveWithAppServer(name);
	}
	const child = spawn(process.execPath, [join(import.meta.dirname, "serve.ts"), name], {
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
		close: () => {
			child.kill();
		},
	};
}
