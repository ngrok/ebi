#!/usr/bin/env node
// The ebi CLI. Each command prints text for a person and JSON with `--json` for an agent.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { errors, isErrorCode, EbiError } from "../core/errors.js";
import { routeManifest, validateRoutes } from "../core/manifest.js";
import type { ManifestRoute } from "../core/manifest.js";
import { matchRoutes } from "../core/routes.js";
import type { RouteDef } from "../core/routes.js";
import { addRouteToSource, routeModuleSource } from "./add-route.js";
import type { RouteKind } from "./add-route.js";

const usage = `Usage: ebi <command> [options]

Commands (each reads app/routes.ts, or --routes <file>):
  routes [file]     List the routes of app/routes.ts (or [file]). --json for the manifest.
  explain <code>    Print the cause and the fix of an error code. --json for an object.
  errors            List each error code. --json for the catalog.
  match <url>       Print the segments that render a URL, with their keys and params. --json for the list.
  add route <id> <path> [--server | --client] [--parent <layout>] [--module <file>] [--routes <file>]
                    Add a route to routes.ts and write its module. A server route is the default.
`;

/** Loads a routes file through Vite, so TypeScript and the app's aliases work. Route modules are not loaded. */
async function loadRoutes(file: string): Promise<RouteDef[]> {
	const { runnerImport } = await import("vite");
	const { module } = await runnerImport<{ default: RouteDef[] }>(path.resolve(file));
	validateRoutes(module.default);
	return module.default;
}

/** The directory of the route modules: the one of the first `import("...")` in the file, else `.`. */
function moduleDirectory(source: string): string {
	const first = /import\(\s*["'](?<specifier>\.[^"']*)["']/u.exec(source)?.groups?.specifier;
	return first == null ? "." : path.posix.dirname(first);
}

/** The segments that render a URL, outermost first, or `undefined` when no route matches. */
async function matchUrl(
	url: string,
	routesFile: string,
): Promise<{ id: string; key: string; params: Record<string, string> }[] | undefined> {
	const pathname = URL.parse(url, "http://localhost")?.pathname ?? url;
	return matchRoutes(await loadRoutes(routesFile), pathname)?.map((match) => ({
		id: match.route.id,
		key: match.key,
		params: match.params,
	}));
}

/** Adds a route to the routes file, writes its module, and returns the two files, relative to the cwd. */
async function addRoute({
	id,
	path: routePath,
	kind,
	routesFile,
	moduleFile,
	parent,
}: {
	id: string;
	path: string;
	kind: RouteKind;
	routesFile: string;
	moduleFile: string | undefined;
	parent: string | undefined;
}): Promise<string[]> {
	const routesPath = path.resolve(routesFile);
	if (routeManifest(await loadRoutes(routesPath)).some((item) => item.id === id)) {
		throw new EbiError({ code: "EBI_ROUTE_DUPLICATE_ID", detail: `id \`${id}\`` });
	}
	const source = readFileSync(routesPath, "utf8");
	const modulePath =
		moduleFile == null
			? path.resolve(path.dirname(routesPath), moduleDirectory(source), `${id}.tsx`)
			: path.resolve(moduleFile);
	if (existsSync(modulePath)) {
		throw new EbiError({
			code: "EBI_CLI_MODULE_EXISTS",
			detail: path.relative(process.cwd(), modulePath),
		});
	}
	const specifier = path.relative(path.dirname(routesPath), modulePath).split(path.sep).join("/");
	const next = addRouteToSource({
		source,
		id,
		path: routePath,
		kind,
		modulePath: specifier.startsWith(".") ? specifier : `./${specifier}`,
		parent,
	});
	mkdirSync(path.dirname(modulePath), { recursive: true });
	writeFileSync(modulePath, routeModuleSource({ id, path: routePath, kind }));
	writeFileSync(routesPath, next);
	return [path.relative(process.cwd(), routesPath), path.relative(process.cwd(), modulePath)];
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
			if (argument !== "route" || id == null || routePath?.startsWith("/") !== true) {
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
