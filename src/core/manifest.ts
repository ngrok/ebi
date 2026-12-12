import { EbiError } from "./errors.js";
import { isModuleFacts, PAYLOAD_SEGMENT, requestSpelling } from "./routes.js";
import type { RouteDef } from "./routes.js";

/** One route as JSON: what `ebi routes --json` prints and what an agent reads. */
export type ManifestRoute = {
	id: string;
	/** `null` for a layout. */
	path: string | null;
	kind: "layout" | "server" | "client" | "resource";
	params: string[];
	parent: string | null;
	prerender: boolean;
	/** Whether the route declares queries for intent prefetch and streamed hydration. */
	prefetch: boolean;
};

/**
 * Checks a route table at build time and in development, and throws the first `EbiError` it finds.
 *
 * @example
 * validateRoutes([route("home", "/", {})]); // throws EBI_ROUTE_NO_MODULE
 */
export function validateRoutes(routes: readonly RouteDef[]): void {
	const ids = new Set<string>();
	/** The kind of the first route at each path: a page and a resource cannot share one. */
	const paths = new Map<string, RouteDef>();
	const visit = (list: readonly RouteDef[]) => {
		for (const item of list) {
			if (ids.has(item.id)) {
				throw new EbiError({ code: "EBI_ROUTE_DUPLICATE_ID", detail: `id \`${item.id}\`` });
			}
			ids.add(item.id);
			// A layout has `server` or `client`, as a page does.
			const named = `${item.children == null ? "route" : "layout"} \`${item.id}\``;
			if (item.server == null && item.client == null) {
				throw new EbiError({ code: "EBI_ROUTE_NO_MODULE", detail: named });
			} else if (item.server != null && item.client != null) {
				throw new EbiError({ code: "EBI_ROUTE_BOTH_MODULES", detail: named });
			} else if (item.kind === "resource" && item.client != null) {
				throw new EbiError({ code: "EBI_RESOURCE_CLIENT", detail: named });
			}
			if (item.children != null) {
				visit(item.children);
			}
			if (item.path?.split("/").includes(PAYLOAD_SEGMENT) === true) {
				throw new EbiError({ code: "EBI_ROUTE_RESERVED", detail: `route \`${item.id}\`` });
			}
			if (item.path != null && item.children == null) {
				// Why the spelling of a request: `/café` and `/caf%C3%A9` are one URL.
				const path = requestSpelling(item.path);
				const other = paths.get(path);
				if (other != null && (other.kind === "resource") !== (item.kind === "resource")) {
					throw new EbiError({
						code: "EBI_RESOURCE_PAGE_CONFLICT",
						detail: `\`${other.id}\` and \`${item.id}\` at \`${item.path}\``,
					});
				}
				paths.set(path, item);
			}
		}
	};
	visit(routes);
}

/**
 * Checks that the build dropped each route module of the other side: the rsc build keeps `server`
 * and drops `client`, and the ssr and client builds do the opposite. Why at load and not only in
 * the Vite plugin: the plugin rewrites only the options that the routes file spells out, and an
 * options object from another module, a spread, or a plugin's generated code passes it.
 *
 * @example
 * assertDropped([route("home", "/", { server: () => import("./home.tsx") })], "server"); // throws EBI_ROUTE_IMPORT_FORM
 */
export function assertDropped(routes: readonly RouteDef[], side: "server" | "client"): void {
	const kept = side === "server" ? "client" : "server";
	for (const item of routes) {
		// Why not only a function: an eager `import()` promise also loads the module.
		if (item[side] != null && item[side] !== true && !isModuleFacts(item[side])) {
			throw new EbiError({
				code: "EBI_ROUTE_IMPORT_FORM",
				detail: `route \`${item.id}\`: its \`${side}\` module reached a build that must not load it`,
			});
		}
		// Why: only the build writes `true`, so a `true` on the kept side came from the app, and the
		// build has no module to load.
		if (item[kept] != null && typeof item[kept] !== "function") {
			throw new EbiError({
				code: "EBI_ROUTE_IMPORT_FORM",
				detail: `route \`${item.id}\`: its \`${kept}\` option is not \`() => import("./file")\``,
			});
		}
		if (item.children != null) {
			assertDropped(item.children, side);
		}
	}
}

function kindOf(item: RouteDef): ManifestRoute["kind"] {
	if (item.children != null) {
		return "layout";
	}
	if (item.kind === "resource") {
		return "resource";
	}
	return item.client == null ? "server" : "client";
}

/**
 * The param names of a path pattern, in order: each `:name`, and `*` for a splat at its end. Why a
 * `Set`: a match has one value for each name, also when the pattern has the name two times.
 */
function paramNames(path: string): string[] {
	const parts = path.split("/").filter((part) => part !== "");
	const names = parts.flatMap((part, index) => {
		if (part === "*" && index === parts.length - 1) {
			return ["*"];
		}
		return part.startsWith(":") ? [part.slice(1)] : [];
	});
	return [...new Set(names)];
}

/**
 * The route table as JSON, in definition order.
 *
 * @example
 * routeManifest(routes)[1]; // => { id: "home", path: "/", kind: "server", params: [], parent: "root", prerender: true, prefetch: false }
 */
export function routeManifest(routes: readonly RouteDef[]): ManifestRoute[] {
	const out: ManifestRoute[] = [];
	const visit = (list: readonly RouteDef[], parent: string | null) => {
		for (const item of list) {
			out.push({
				id: item.id,
				path: item.path ?? null,
				kind: kindOf(item),
				// Why only a page: the matcher reads no path of a layout, so a layout has no params.
				params: item.children == null ? paramNames(item.path ?? "") : [],
				parent,
				prerender: item.prerender === true,
				prefetch: item.prefetch != null,
			});
			if (item.children != null) {
				visit(item.children, item.id);
			}
		}
	};
	visit(routes, null);
	return out;
}

/**
 * The dev warning for each root layout that declares `prefetch`. Why a warning and no error: the
 * result is correct, and the cost is the app's choice. No `Suspense` boundary can be above a root
 * layout, so its document cannot leave before the layout's queries answer.
 *
 * @example
 * rootPrefetchWarnings([layout("root", { server, prefetch }, [])]); // => ["[ebi] The root layout `root` declares …"]
 */
export function rootPrefetchWarnings(routes: readonly RouteDef[]): string[] {
	return routes
		.filter((item) => item.children != null && item.prefetch != null)
		.map(
			(item) =>
				`[ebi] The root layout \`${item.id}\` declares \`prefetch\`. No \`Suspense\` boundary can be above a root layout, so each document under it waits for these queries before its first byte. A query that misses its time budget (\`queryTimeoutMs\`) holds the document until it answers. To send the document at once, declare the queries in a layout under a \`Suspense\` boundary.`,
		);
}
