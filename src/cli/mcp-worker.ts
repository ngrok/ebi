// One job of `ebi mcp` in its own process. Why a process: a routes file, a Vite config, and a build
// run app code, and app code can write to file descriptor 1, which is the MCP protocol stream. The
// server starts this file with its stdout away from the protocol, and gets the answer over IPC.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { EbiError, errors, setErrorCatalog } from "../core/errors.js";
import { routeManifest } from "../core/manifest.js";
import { addRoute, loadRoutes, matchUrl } from "./commands.js";
import type { RouteKind } from "./add-route.js";

// Why: this process does not run `cli.ts`, and an agent reads the cause and the fix in each error.
setErrorCatalog(errors);

export type Job =
	| { op: "routes"; routes: string }
	| { op: "match"; url: string; routes: string }
	| {
			op: "add_route";
			id: string;
			path: string;
			kind: RouteKind;
			routes: string;
			module: string | undefined;
			parent: string | undefined;
	  }
	| { op: "build" };

export type JobResult =
	| { ok: unknown }
	| { error: { code?: string; message: string; fix?: string } };

/** The tag of a job's reply. Why: app code in the worker can send its own IPC messages. */
export const REPLY = "ebi:job-reply";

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

/**
 * Runs the app's production build once, and returns the gzip size of its client JavaScript. Why
 * `watch: null`: a config with `build.watch` would never end. Why the size here: it reads the
 * output directory of this build, not a second config load.
 */
async function build(): Promise<{ clientJsGzipBytes: number | null }> {
	const { createBuilder } = await import("vite");
	const builder = await createBuilder({ mode: "production", build: { watch: null } });
	await builder.buildApp();
	const client = builder.environments.client;
	if (client == null) {
		return { clientJsGzipBytes: null };
	}
	return {
		clientJsGzipBytes: clientJsBytes(path.resolve(builder.config.root, client.config.build.outDir)),
	};
}

/**
 * Runs one job in the current process.
 *
 * @example
 * await runJob({ op: "routes", routes: "app/routes.ts" });
 */
export async function runJob(job: Job): Promise<unknown> {
	switch (job.op) {
		case "routes": {
			return routeManifest(await loadRoutes(job.routes));
		}
		case "match": {
			const matches = await matchUrl(job.url, job.routes);
			if (matches == null) {
				throw new EbiError({ code: "EBI_NOT_FOUND", detail: job.url });
			}
			return matches;
		}
		case "add_route": {
			const files = await addRoute({
				id: job.id,
				path: job.path,
				kind: job.kind,
				routesFile: job.routes,
				moduleFile: job.module,
				parent: job.parent,
			});
			return { id: job.id, path: job.path, kind: job.kind, files };
		}
		case "build": {
			return build();
		}
		default: {
			throw new Error("Unknown job");
		}
	}
}

/** The answer to one job, with an error as data so it can cross IPC. */
export async function answerJob(job: Job): Promise<JobResult> {
	try {
		return { ok: await runJob(job) };
	} catch (error) {
		// Why stderr: the server scans the build output for error codes.
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		return {
			error:
				error instanceof EbiError
					? { code: error.code, message: error.message, fix: error.fix ?? errors[error.code].fix }
					: { message: String(error) },
		};
	}
}

/** Answers the job. The server stops this process once it has the answer. */
async function main(job: Job): Promise<void> {
	const result = await answerJob(job);
	process.send?.({ type: REPLY, result });
}

if (import.meta.main) {
	process.once("message", (job: Job) => {
		void main(job);
	});
}
