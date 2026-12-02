#!/usr/bin/env node
// The ebi CLI. Each command prints text for a person and JSON with `--json` for an agent.

import path from "node:path";
import { parseArgs } from "node:util";

import { errors, isErrorCode, EbiError } from "../core/errors.js";
import { routeManifest, validateRoutes } from "../core/manifest.js";
import type { ManifestRoute } from "../core/manifest.js";
import type { RouteDef } from "../core/routes.js";

const usage = `Usage: ebi <command> [options]

Commands:
  routes [file]     List the routes of app/routes.ts (or [file]). --json for the manifest.
  explain <code>    Print the cause and the fix of an error code. --json for an object.
  errors            List each error code. --json for the catalog.
`;

/** Loads a routes file through Vite, so TypeScript and the app's aliases work. Route modules are not loaded. */
async function loadRoutes(file: string): Promise<RouteDef[]> {
	const { runnerImport } = await import("vite");
	const { module } = await runnerImport<{ default: RouteDef[] }>(path.resolve(file));
	validateRoutes(module.default);
	return module.default;
}

function formatRoute(item: ManifestRoute): string {
	const where = item.path ?? "(layout)";
	const flags = [item.kind, item.prerender && "prerender", item.prefetch && "prefetch"].filter(
		Boolean,
	);
	return `${where.padEnd(32)} ${item.id.padEnd(20)} ${flags.join(" ")}`;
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
		options: { json: { type: "boolean", default: false }, help: { type: "boolean", short: "h" } },
	});
	const [command, argument] = positionals;
	const print = (text: string, json: unknown) => {
		write(values.json ? `${JSON.stringify(json, null, 2)}\n` : `${text}\n`);
	};
	switch (command) {
		case "routes": {
			const manifest = routeManifest(await loadRoutes(argument ?? "app/routes.ts"));
			print(manifest.map((item) => formatRoute(item)).join("\n"), manifest);
			return 0;
		}
		case "explain": {
			if (argument == null || !isErrorCode(argument)) {
				print(`Unknown error code: ${argument ?? "(none)"}. Run \`ebi errors\` for the list.`, {
					error: "unknown code",
					code: argument ?? null,
				});
				return 1;
			}
			const entry = errors[argument];
			print(`${argument}\n\nCause: ${entry.cause}\nFix: ${entry.fix}`, {
				code: argument,
				...entry,
			});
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
