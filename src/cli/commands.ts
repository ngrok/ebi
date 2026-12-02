// The commands that the CLI and the MCP server share. Each takes named options and returns JSON data.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { EbiError } from "../core/errors.js";
import { routeManifest, validateRoutes } from "../core/manifest.js";
import { matchRoutes } from "../core/routes.js";
import type { RouteDef } from "../core/routes.js";
import { addRouteToSource, routeModuleSource } from "./add-route.js";
import type { RouteKind } from "./add-route.js";

/** Loads a routes file through Vite, so TypeScript and the app's aliases work. Route modules are not loaded. */
export async function loadRoutes(file: string): Promise<RouteDef[]> {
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
export async function matchUrl(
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
export async function addRoute({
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
