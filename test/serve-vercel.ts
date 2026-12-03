// Serves a fixture's `.vercel/output` as Vercel's edge does, close enough for the fixture checks:
// the routes of `config.json` (Build Output API v3), the files of `static/` for the CDN, and the one
// function for each other request. Each answer has `x-vercel-test: cdn`, `function`, or `none`, so a check
// can tell which one answered. It writes its URL as the first line of stdout.
// Usage: node test/serve-vercel.ts <fixture>
//
// It covers the route fields that `@ngrok/app-server`'s `vercel()` writes: `src`, `dest`,
// `methods`, `headers`, `continue`, and the `filesystem` and `hit` phases. It does not compress.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { fixturesDirectory } from "./harness.ts";

type Route = {
	src?: string;
	dest?: string;
	methods?: string[];
	headers?: Record<string, string>;
	continue?: boolean;
	handle?: string;
	has?: unknown;
	missing?: unknown;
};
type FunctionHandler = (incoming: IncomingMessage, outgoing: ServerResponse) => Promise<void>;

const [name = "site-vercel"] = process.argv.slice(2);
// Why a copy outside the repo: Node would find a package that the deploy lacks in the repo's own
// `node_modules`, and the function would pass here and fail on Vercel.
const output = mkdtempSync(join(tmpdir(), "ebi-vercel-"));
process.on("exit", () => {
	rmSync(output, { recursive: true, force: true });
});
for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.on(signal, () => {
		process.exit(0);
	});
}
cpSync(join(fixturesDirectory, name, ".vercel", "output"), output, { recursive: true });
const staticDirectory = join(output, "static");
const functionDirectory = join(output, "functions", "index.func");
const config = JSON.parse(readFileSync(join(output, "config.json"), "utf8")) as {
	version?: number;
	routes: Route[];
};
if (config.version !== 3) {
	throw new Error("serve-vercel needs `version: 3` in `config.json` (Build Output API v3)");
}
// Why refuse: this copy does not evaluate header conditions, so it would pick the wrong target.
const conditional = config.routes.find((entry) => entry.has != null || entry.missing != null);
if (conditional != null) {
	throw new Error(
		`serve-vercel cannot evaluate \`has\` or \`missing\`: ${JSON.stringify(conditional)}`,
	);
}
const vcConfig = JSON.parse(readFileSync(join(functionDirectory, ".vc-config.json"), "utf8")) as {
	handler: string;
	runtime?: string;
	launcherType?: string;
	supportsResponseStreaming?: boolean;
};
// Why the Node of this process: CI runs the Node of `.nvmrc`, and the function must run on it too.
const runtime = `nodejs${process.versions.node.split(".")[0] ?? ""}.x`;
if (vcConfig.runtime !== runtime || vcConfig.launcherType !== "Nodejs") {
	throw new Error(
		`serve-vercel needs \`runtime: "${runtime}"\` and \`launcherType: "Nodejs"\` in \`.vc-config.json\``,
	);
}
// Why refuse: this copy always streams, and Vercel buffers a function that does not ask to stream.
if (vcConfig.supportsResponseStreaming !== true) {
	throw new Error("serve-vercel needs `supportsResponseStreaming: true` in `.vc-config.json`");
}

// Why the working directory: Vercel runs the function in its own directory.
process.chdir(functionDirectory);
const functionModule = (await import(
	pathToFileURL(join(functionDirectory, vcConfig.handler)).href
)) as {
	default: FunctionHandler;
};

const contentTypes: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".rsc": "text/x-component",
};

function staticFile(pathname: string): string | undefined {
	const file = join(staticDirectory, decodeURIComponent(pathname));
	return file.startsWith(staticDirectory) && existsSync(file) && statSync(file).isFile()
		? file
		: undefined;
}

function sendStatic(out: ServerResponse, file: string, headers: Record<string, string>): void {
	out.writeHead(200, {
		"content-type": contentTypes[extname(file)] ?? "application/octet-stream",
		...headers,
		"x-vercel-test": "cdn",
	});
	out.end(readFileSync(file));
}

/** The headers of each `hit`-phase route that matches, as Vercel adds them to a CDN file. */
function hitHeaders(pathname: string, method: string): Record<string, string> {
	const hit = config.routes.findIndex((route) => route.handle === "hit");
	const headers: Record<string, string> = {};
	for (const entry of hit === -1 ? [] : config.routes.slice(hit + 1)) {
		if (entry.handle != null) {
			break;
		}
		if (
			entry.src != null &&
			new RegExp(entry.src, "u").test(pathname) &&
			(entry.methods == null || entry.methods.includes(method))
		) {
			Object.assign(headers, entry.headers);
		}
	}
	return headers;
}

/** Whether a route of the main phase answers this request, and not a `continue` route. */
function answers(entry: Route, pathname: string, method: string): boolean {
	return (
		entry.src != null &&
		entry.continue !== true &&
		new RegExp(entry.src, "u").test(pathname) &&
		(entry.methods == null || entry.methods.includes(method))
	);
}

function handleRequest(message: IncomingMessage, out: ServerResponse): void {
	const pathname = new URL(message.url ?? "/", "http://vercel.local").pathname;
	const method = message.method ?? "GET";
	for (const entry of config.routes) {
		if (entry.handle === "hit") {
			break;
		}
		if (entry.handle === "filesystem") {
			const file = method === "GET" || method === "HEAD" ? staticFile(pathname) : undefined;
			if (file != null) {
				sendStatic(out, file, hitHeaders(pathname, method));
				return;
			}
		} else if (answers(entry, pathname, method)) {
			if (entry.dest === "/index") {
				out.setHeader("x-vercel-test", "function");
				void functionModule.default(message, out);
				return;
			}
			const file = entry.dest == null ? undefined : staticFile(entry.dest);
			if (file != null) {
				sendStatic(out, file, entry.headers ?? {});
				return;
			}
			break;
		}
	}
	// Why a 404: Vercel calls the function only when a route sends the request to it.
	out.writeHead(404, { "x-vercel-test": "none" });
	out.end();
}

const server = createServer(handleRequest);
await new Promise<void>((resolve) => {
	server.listen(0, "127.0.0.1", resolve);
});
const address = server.address() as AddressInfo;
process.stdout.write(`http://127.0.0.1:${address.port}\n`);
