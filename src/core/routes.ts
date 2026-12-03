// Route definitions and URL matching. This module runs in the rsc, ssr, and client environments and in
// the CLI, so it imports nothing at run time.
import type { PathParams, SearchRecord } from "./href.js";
import type { InferOutput, StandardSchemaV1 } from "./standard-schema.js";
import type { RouteErrorValue } from "./route-error.js";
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

/** What a route's `prefetch` gets: the page's params and search params, and the function to declare a query. */
export type PrefetchArgs<RouteParams = Params, Search = unknown> = {
	params: RouteParams;
	search: Search;
	prefetch: (options: QueryOptionsLike) => void;
};

/** What a route's `prefetch` declares: the queries that its page mounts first. */
export type PrefetchFn = (args: PrefetchArgs) => void;

export type ServerRouteModule = {
	default: unknown;
	/** Runs on the server before the component. At build time for a prerendered route. */
	loader?: (args: { params: Params; search: unknown; request: Request; url: URL }) => unknown;
	/** Handles a POST to the route, with or without client JavaScript. Return a `Response` to redirect. */
	action?: (args: { params: Params; request: Request; url: URL; formData: FormData }) => unknown;
	meta?: (args: {
		loaderData: unknown;
		params: Params;
		url: URL;
		/** The React Router-shaped location, for meta functions shared with React Router apps. */
		location: { pathname: string; search: string };
	}) => readonly MetaDescriptor[];
	/** Renders in place of the route when its loader or component throws. A `"use client"` component. */
	ErrorBoundary?: unknown;
	/** Route data that `useMatches()` reads in the browser, such as a breadcrumb. From a `"use client"` module. */
	handle?: unknown;
};

export type MetaDescriptor = Record<string, unknown>;

export type ClientRouteModule = { default: unknown; ErrorBoundary?: unknown; handle?: unknown };

export type RouteDef = {
	id: string;
	/** The absolute pattern of a page, such as `/endpoints/:id`. A layout has none. */
	path?: string;
	/** A server route or layout. `true` in the ssr and client builds. */
	server?: (() => Promise<ServerRouteModule>) | true;
	/** A client route: the browser renders it, so a navigation to it needs no server payload. */
	client?: (() => Promise<ClientRouteModule>) | true;
	/**
	 * The queries to warm on intent and to stream into the document on the first load.
	 * Why a method: each route types its own params, and a method's parameter is bivariant, so a
	 * typed route still fits `RouteDef`.
	 */
	// oxlint-disable-next-line typescript/method-signature-style -- the bivariance above is the point.
	prefetch?(args: PrefetchArgs): void;
	/** A Standard Schema (zod, valibot, …) for the page's search params. Pages only. */
	search?: StandardSchemaV1;
	/** Prerender at build time. A page with dynamic holes gets a partial prerender (PPR) shell. */
	prerender?: boolean;
	/** The server's time budget for streamed queries on a document load. After it, the client resumes them. */
	queryTimeoutMs?: number;
	children?: readonly RouteDef[];
};

/** The search params that a page reads: its schema's output, else a `SearchRecord`. */
type SearchOf<Schema> = Schema extends StandardSchemaV1 ? InferOutput<Schema> : SearchRecord;

type CommonOptions = Pick<RouteDef, "server" | "client" | "prerender" | "queryTimeoutMs">;

/** The options of `route()`, typed by the page's path and search schema. */
export type RouteOptions<Path extends string, Schema> = CommonOptions & {
	search?: Schema;
	prefetch?: (args: PrefetchArgs<PathParams<Path>, SearchOf<Schema>>) => void;
};

/** The options of `layout()`. A layout has no params and no search schema of its own. */
export type LayoutOptions = CommonOptions & {
	prefetch?: (args: PrefetchArgs<Record<string, never>, SearchRecord>) => void;
};

/** A page, with its id, path, and search schema in its type, for typed links. */
export type PageRoute<Id extends string, Path extends string, Schema> = RouteDef & {
	readonly id: Id;
	readonly path: Path;
	readonly search?: Schema;
	readonly children?: undefined;
};

/** A layout, with its children in its type, for typed links. */
export type LayoutRoute<Id extends string, Children extends readonly RouteDef[]> = RouteDef & {
	readonly id: Id;
	readonly path?: undefined;
	readonly children: Children;
};

/**
 * A layout: a segment that wraps its children and that a navigation between them keeps.
 *
 * @example
 * layout("root", { server: () => import("./root") }, [route("home", "/", { server: () => import("./home") })]);
 */
export function layout<const Id extends string, const Children extends readonly RouteDef[]>(
	id: Id,
	options: LayoutOptions,
	children: Children,
): LayoutRoute<Id, Children> {
	return { id, ...options, children };
}

/**
 * A page at a URL pattern.
 *
 * @example
 * route("endpoint", "/endpoints/:endpointId", { client: () => import("./endpoint"), prefetch: endpointQueries.detail });
 */
export function route<
	const Id extends string,
	const Path extends string,
	Schema extends StandardSchemaV1 | undefined = undefined,
>(id: Id, path: Path, options: RouteOptions<Path, Schema>): PageRoute<Id, Path, Schema> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the generic options keep the page's types; `RouteDef` widens them at run time only.
	return { id, path, ...options } as PageRoute<Id, Path, Schema>;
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

function findChain(
	routes: readonly RouteDef[],
	pathname: string,
	parents: readonly RouteDef[],
): { chain: RouteDef[]; params: Params } | undefined {
	for (const candidate of routes) {
		if (candidate.children != null) {
			const found = findChain(candidate.children, pathname, [...parents, candidate]);
			if (found != null) {
				return found;
			}
		} else if (candidate.path != null) {
			const params = matchPath(candidate.path, pathname);
			if (params != null) {
				return { chain: [...parents, candidate], params };
			}
		}
	}
	return undefined;
}

/**
 * The chain of segments (each layout, then the page) that renders a path, or `undefined`. The path
 * may have a query string. A page with a `search` schema keys its segment by the query too, so each
 * query gets its own payload; other pages ignore it.
 *
 * @example
 * matchRoutes(routes, "/endpoints/ep_1")?.map((match) => match.key); // => ["root", "shell", "endpoint@/endpoints/ep_1"]
 */
export function matchRoutes(routes: readonly RouteDef[], path: string): Match[] | undefined {
	const [pathname = "", query = ""] = path.split("#", 1)[0]?.split("?", 2) ?? [];
	const found = findChain(routes, pathname, []);
	if (found == null) {
		return undefined;
	}
	const page = found.chain.at(-1);
	const sorted = new URLSearchParams(query);
	sorted.sort();
	const search = page?.search != null && sorted.size > 0 ? `?${sorted.toString()}` : "";
	return found.chain.map((item) =>
		item === page
			? { route: item, params: found.params, key: `${item.id}@${pathname}${search}` }
			: { route: item, params: {}, key: item.id },
	);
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

/** The header of a redirect that the client must follow with a document load. React Router uses the same name. */
export const RELOAD_DOCUMENT_HEADER = "X-Remix-Reload-Document";

/** The longest segment file name before the hash. File systems allow 255 bytes for a name. */
const SEGMENT_NAME_MAX = 120;

/** A 64-bit FNV-1a hash in base 36. Why not `node:crypto`: the core runs in the browser too, and imports nothing. */
function hash(value: string): string {
	let result = 14_695_981_039_346_656_037n;
	for (const char of value) {
		// oxlint-disable-next-line eslint/no-bitwise -- FNV-1a is defined by an XOR.
		result ^= BigInt(char.codePointAt(0) ?? 0);
		result = BigInt.asUintN(64, result * 1_099_511_628_211n);
	}
	return result.toString(36);
}

/**
 * The URL of a prerendered segment payload in `directory`, the build's segment directory. A long key
 * keeps a readable prefix and adds a hash of the whole key, so the file name stays under the file
 * system's limit.
 *
 * @example
 * segmentFile("about@/about", { directory: "/assets/ebi/1a2b3c4d/" }); // => "/assets/ebi/1a2b3c4d/about~40~2Fabout.rsc"
 */
export function segmentFile(key: string, { directory }: { directory: string }): string {
	const name = encodeURIComponent(key).replaceAll("%", "~");
	return name.length <= SEGMENT_NAME_MAX
		? `${directory}${name}.rsc`
		: `${directory}${name.slice(0, SEGMENT_NAME_MAX - 20)}-${hash(key)}.rsc`;
}

/**
 * One segment of a document or a navigation payload. `element` is a React node. `boundary` is the
 * route's `ErrorBoundary`, a client component. `error` is set when the route's loader failed. `data`
 * is the server route's loader data, so `useMatches` and `useRouteLoaderData` can read it. `handle`
 * is the server route's `handle` export, a client reference that `useMatches` reads in the browser.
 */
export type Segment = {
	id: string;
	key: string;
	element: unknown;
	boundary?: unknown;
	error?: RouteErrorValue;
	data?: unknown;
	handle?: unknown;
};

export type QueryEntry =
	| { key: readonly unknown[]; ok: true; data: unknown; at: number }
	| { key: readonly unknown[]; ok: false; late?: Promise<unknown> };

/** The answer to a navigation or a form submit: the segments the client lacks, or a redirect. */
export type NavPayload = {
	segments: Segment[];
	redirect?: string;
	/** The redirect needs a document load, as from React Router's `redirectDocument`. */
	reload?: boolean;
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
