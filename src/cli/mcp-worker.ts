// One job of `ebi mcp` in its own process. Why a process: a routes file or a Vite config runs app
// code, and app code can write to file descriptor 1, which is the MCP protocol stream. The server
// starts this file with its stdout on the server's stderr, and gets the answer over IPC.

import { EbiError } from "../core/errors.js";
import { routeManifest } from "../core/manifest.js";
import { addRoute, loadRoutes, matchUrl } from "./commands.js";
import type { RouteKind } from "./add-route.js";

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
	| { op: "client_out_dir" };

export type JobResult =
	| { ok: unknown }
	| { error: { code?: string; message: string; fix?: string } };

/** The client build directory from the app's Vite config, or `build/client`. */
async function clientOutDir(): Promise<string> {
	const path = await import("node:path");
	const { resolveConfig } = await import("vite");
	const config = await resolveConfig({ logLevel: "silent" }, "build", "production", "production");
	return path.resolve(config.root, config.environments.client?.build.outDir ?? "build/client");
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
		case "client_out_dir": {
			return clientOutDir();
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
		return {
			error:
				error instanceof EbiError
					? { code: error.code, message: error.message, fix: error.fix }
					: { message: String(error) },
		};
	}
}

/** Answers the job and lets the process end. */
async function main(job: Job): Promise<void> {
	const result = await answerJob(job);
	process.send?.(result, () => {
		process.disconnect?.();
	});
}

if (import.meta.main) {
	process.once("message", (job: Job) => {
		void main(job);
	});
}
