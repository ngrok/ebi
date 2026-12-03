#!/usr/bin/env node
// The ebi CLI. Each command prints text for a person and JSON with `--json` for an agent.

import { parseArgs } from "node:util";

import { errors, isErrorCode, EbiError, setErrorCatalog } from "../core/errors.js";
import { routeManifest } from "../core/manifest.js";
import type { ManifestRoute } from "../core/manifest.js";
import { addRoute, loadRoutes, matchUrl } from "./commands.js";

setErrorCatalog(errors);

const usage = `Usage: ebi <command> [options]

Commands (each reads app/routes.ts, or --routes <file>):
  routes [file]     List the routes of app/routes.ts (or [file]). --json for the manifest.
  explain <code>    Print the cause and the fix of an error code. --json for an object.
  errors            List each error code. --json for the catalog.
  match <url>       Print the segments that render a URL, with their keys and params. --json for the list.
  add route <id> <path> [--server | --client] [--parent <layout>] [--module <file>] [--routes <file>]
                    Add a route to routes.ts and write its module. A server route is the default.
  mcp               Serve the commands as MCP tools on stdio, for an agent.
`;

function formatRoute(item: ManifestRoute): string {
	const where = item.path ?? "(layout)";
	const flags = [item.kind, item.prerender && "prerender", item.prefetch && "prefetch"].filter(
		Boolean,
	);
	return `${where.padEnd(32)} ${item.id.padEnd(20)} ${flags.join(" ")}`;
}

/** Prints the cause and the fix of an error code, and returns the exit code. */
function explain(
	argument: string | undefined,
	print: (text: string, json: unknown) => void,
): number {
	const code = argument ?? "";
	if (!isErrorCode(code)) {
		print(`Unknown error code: ${argument ?? "(none)"}. Run \`ebi errors\` for the list.`, {
			error: "unknown code",
			code: argument ?? null,
		});
		return 1;
	}
	const entry = errors[code];
	print(`${code}\n\nCause: ${entry.cause}\nFix: ${entry.fix}`, { code, ...entry });
	return 0;
}

/** Runs one command and returns the exit code. */
export async function main(
	argv: readonly string[],
	write: (text: string) => void = (text) => {
		process.stdout.write(text);
	},
): Promise<number> {
	const { values, positionals } = parseArgs({
		args: [...argv],
		allowPositionals: true,
		options: {
			json: { type: "boolean", default: false },
			help: { type: "boolean", short: "h" },
			server: { type: "boolean", default: false },
			client: { type: "boolean", default: false },
			parent: { type: "string" },
			module: { type: "string" },
			routes: { type: "string", default: "app/routes.ts" },
		},
	});
	const [command, argument, ...rest] = positionals;
	const print = (text: string, json: unknown) => {
		write(values.json ? `${JSON.stringify(json, null, 2)}\n` : `${text}\n`);
	};
	switch (command) {
		case "routes": {
			const manifest = routeManifest(await loadRoutes(argument ?? values.routes));
			print(manifest.map((item) => formatRoute(item)).join("\n"), manifest);
			return 0;
		}
		case "explain": {
			return explain(argument, print);
		}
		case "match": {
			if (argument == null) {
				write(usage);
				return 1;
			}
			const matches = await matchUrl(argument, values.routes);
			if (matches == null) {
				print(`EBI_NOT_FOUND: no route matches ${argument}. Run \`ebi routes\` for the list.`, {
					error: "EBI_NOT_FOUND",
					url: argument,
				});
				return 1;
			}
			print(
				matches
					.map(
						(match) =>
							`${match.id.padEnd(20)} ${match.key.padEnd(40)} ${JSON.stringify(match.params)}`,
					)
					.join("\n"),
				matches,
			);
			return 0;
		}
		case "add": {
			const [id, routePath] = rest;
			if (argument !== "route" || id == null || routePath == null) {
				write(usage);
				return 1;
			}
			const kind = values.client ? "client" : "server";
			const files = await addRoute({
				id,
				path: routePath,
				kind,
				routesFile: values.routes,
				moduleFile: values.module,
				parent: values.parent,
			});
			print(`Added ${kind} route \`${id}\` at ${routePath}.\nChanged ${files.join(" and ")}.`, {
				id,
				path: routePath,
				kind,
				files,
			});
			return 0;
		}
		case "mcp": {
			// Why a lazy import: the other commands do not load the server.
			await (await import("./mcp.js")).serveMcp({ routes: values.routes });
			return 0;
		}
		case "errors": {
			print(
				Object.entries(errors)
					.map(([code, entry]) => `${code}  ${entry.cause}`)
					.join("\n"),
				errors,
			);
			return 0;
		}
		default: {
			write(usage);
			return values.help === true ? 0 : 1;
		}
	}
}

if (import.meta.main) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (error) {
		// Why the code on its own line: an agent can match it with no parsing of the message.
		if (error instanceof EbiError) {
			process.stderr.write(`${error.code}\n${error.message}\n`);
		} else {
			process.stderr.write(`${String(error)}\n`);
		}
		process.exitCode = 1;
	}
}
