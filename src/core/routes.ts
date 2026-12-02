// Route definitions and URL matching. This module runs in the rsc, ssr, and client environments and in
// the CLI, so it imports nothing at run time.
//
// Why `server: true` exists: in the ssr and client builds the Vite plugin rewrites
// `server: () => import(...)` to `server: true`, so server-only route code never reaches those bundles.
// The rsc build rewrites `client: () => import(...)` to `client: true` the same way.

/** The smallest query-options shape that the Query integration needs. A `queryOptions()` result fits it. */
export type QueryOptionsLike = {
	queryKey: readonly unknown[];
	queryFn?: (context: { queryKey: readonly unknown[]; signal: AbortSignal }) => unknown;
	staleTime?: number;
};

export type Params = Record<string, string>;

/** What a route's `prefetch` declares: the queries that its page mounts first. */
export type PrefetchFn = (args: {
	params: Params;
	prefetch: (options: QueryOptionsLike) => void;
}) => void;

export type ServerRouteModule = {
	default: unknown;
	/** Runs on the server before the component. At build time for a prerendered route. */
	loader?: (args: { params: Params; request: Request; url: URL }) => unknown;
	/** Handles a POST to the route, with or without client JavaScript. Return a `Response` to redirect. */
	action?: (args: { params: Params; request: Request; url: URL; formData: FormData }) => unknown;
	meta?: (args: {
		loaderData: unknown;
		params: Params;
		url: URL;
		/** The React Router-shaped location, for meta functions shared with React Router apps. */
		location: { pathname: string; search: string };
	}) => readonly MetaDescriptor[];
};

export type MetaDescriptor = Record<string, unknown>;

export type ClientRouteModule = { default: unknown };

export type RouteDef = {
	id: string;
	/** The absolute pattern of a page, such as `/endpoints/:id`. A layout has none. */
	path?: string;
	/** A server route or layout. `true` in the ssr and client builds. */
	server?: (() => Promise<ServerRouteModule>) | true;
	/** A client route: the browser renders it, so a navigation to it needs no server payload. */
	client?: (() => Promise<ClientRouteModule>) | true;
	/** The queries to warm on intent and to stream into the document on the first load. */
	prefetch?: PrefetchFn;
	/** Prerender at build time. A page with dynamic holes gets a partial prerender (PPR) shell. */
	prerender?: boolean;
	/** The server's time budget for streamed queries on a document load. After it, the client resumes them. */
	queryTimeoutMs?: number;
	children?: RouteDef[];
};

type RouteOptions = Omit<RouteDef, "id" | "path" | "children">;

/**
 * A layout: a segment that wraps its children and that a navigation between them keeps.
 *
 * @example
 * layout("root", { server: () => import("./root") }, [route("home", "/", { server: () => import("./home") })]);
 */
export function layout(id: string, options: RouteOptions, children: RouteDef[]): RouteDef {
	return { id, ...options, children };
}

/**
 * A page at a URL pattern.
 *
 * @example
 * route("endpoint", "/endpoints/:endpointId", { client: () => import("./endpoint"), prefetch: endpointQueries.detail });
 */
export function route(id: string, path: string, options: RouteOptions): RouteDef {
	return { id, path, ...options };
}

export type Match = {
	route: RouteDef;
	params: Params;
	/** The cache key of the segment's payload. A layout has no params, so its key is its id. */
	key: string;
};

/**
 * The params of a pathname that matches a pattern, or `undefined`. A trailing `*` matches the rest.
 *
 * @example
 * matchPath("/endpoints/:id", "/endpoints/ep_1"); // => { id: "ep_1" }
 */
export function matchPath(pattern: string, pathname: string): Params | undefined {
	const parts = pattern.split("/").filter(Boolean);
	const segments = pathname.split("/").filter(Boolean);
	const splat = parts.at(-1) === "*";
	if (splat ? segments.length < parts.length - 1 : parts.length !== segments.length) {
		return undefined;
	}
	const params: Params = {};
	for (const [index, part] of parts.entries()) {
		if (part === "*" && index === parts.length - 1) {
			params["*"] = segments
				.slice(index)
				.map((segment) => decodeURIComponent(segment))
				.join("/");
			return params;
		}
		const segment = segments[index] ?? "";
		if (part.startsWith(":")) {
			params[part.slice(1)] = decodeURIComponent(segment);
		} else if (part !== segment) {
			return undefined;
		}
	}
	return params;
}

/**
 * The chain of segments (each layout, then the page) that renders a pathname, or `undefined`.
 *
 * @example
 * matchRoutes(routes, "/endpoints/ep_1")?.map((match) => match.key); // => ["root", "shell", "endpoint@/endpoints/ep_1"]
 */
export function matchRoutes(
	routes: readonly RouteDef[],
	pathname: string,
	parents: readonly RouteDef[] = [],
): Match[] | undefined {
	for (const candidate of routes) {
		if (candidate.children != null) {
			const matches = matchRoutes(candidate.children, pathname, [...parents, candidate]);
			if (matches != null) {
				return matches;
			}
		} else if (candidate.path != null) {
			const params = matchPath(candidate.path, pathname);
			if (params != null) {
				return [
					...parents.map((parent) => ({ route: parent, params: {}, key: parent.id })),
					{ route: candidate, params, key: `${candidate.id}@${pathname}` },
				];
			}
		}
	}
	return undefined;
}

/**
 * Each route, depth first.
 *
 * @yields Each route, then its children.
 */
export function* walkRoutes(routes: readonly RouteDef[]): Generator<RouteDef> {
	for (const candidate of routes) {
		yield candidate;
		if (candidate.children != null) {
			yield* walkRoutes(candidate.children);
		}
	}
}

/** Each pathname to prerender: the pages with `prerender` and no params. */
export function staticPaths(routes: readonly RouteDef[]): string[] {
	const paths: string[] = [];
	for (const candidate of walkRoutes(routes)) {
		if (candidate.prerender === true && candidate.path != null && !candidate.path.includes(":")) {
			paths.push(candidate.path);
		}
	}
	return paths;
}

/** The first byte of a segment file whose payload is complete (`F`). */
export const SEGMENT_FULL = 70;
/** The first byte of a segment file whose holes are still open (`P`): the client fetches them on use. */
export const SEGMENT_PARTIAL = 80;

/** The URL of a prerendered segment payload. */
export function segmentFile(key: string): string {
	return `/_ebi/s/${encodeURIComponent(key).replaceAll("%", "~")}.rsc`;
}

/** One segment of a document or a navigation payload. `element` is a React node. */
export type Segment = { id: string; key: string; element: unknown };

export type QueryEntry =
	| { key: readonly unknown[]; ok: true; data: unknown; at: number }
	| { key: readonly unknown[]; ok: false; late?: Promise<unknown> };

/** The answer to a navigation or a form submit: the segments the client lacks, or a redirect. */
export type NavPayload = {
	segments: Segment[];
	redirect?: string;
	actionData?: unknown;
};

/** The payload of a document: every segment of the page, plus its streamed queries. */
export type Payload = NavPayload & {
	/** The page route and its params, so the client can rebuild its matches and seed queries. */
	leaf: { id: string; params: Params };
	url: string;
	/** The page's streamed queries. In a PPR shell this never resolves, so it is a dynamic hole. */
	queries?: Promise<QueryEntry[]> | null;
};
