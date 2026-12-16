// Route definitions and URL matching. This module runs in the rsc, ssr, and client environments and in
// the CLI, so it imports nothing at run time.
import type { DataWithResponseInit } from "./data.js";
import type { PathParams, RoutePath, SearchOutput, SearchRecord } from "./href.js";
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

/**
 * The `handleError` export of the routes file. It gets each server error that ebi catches: a loader,
 * an action, or a render that throws, on the server or in the HTML. It does not get a thrown
 * `Response`, such as a redirect or `notFound()`. The client build does not hold it, nor an import
 * that only it reads.
 *
 * @example
 * // app/routes.ts
 * export const handleError: HandleError = (error, { request, routeId }) => {
 *   tracker.capture(error, { url: request.url, routeId });
 * };
 */
export type HandleError = (
	error: unknown,
	info: {
		request: Request;
		/** The params of the route that threw, or of the page. */
		params: Params;
		/** The id of the route whose loader or action threw. `undefined` for a render error. */
		routeId: string | undefined;
		/** The id that the error's `digest` holds in the browser, as `useRouteError()` returns it. */
		digest: string | undefined;
	},
) => void | Promise<void>;

/** What a route's `prefetch` gets: the page's params and search params, and the function to declare a query. */
export type PrefetchArgs<RouteParams = Params, Search = unknown> = {
	params: RouteParams;
	search: Search;
	prefetch: (options: QueryOptionsLike) => void;
};

/**
 * What a route's `prefetch` declares: the queries that its page mounts first. The server waits for a
 * promise that it returns before it reads the declared queries.
 */
export type PrefetchFn = (args: PrefetchArgs) => void | Promise<void>;

export type ServerRouteModule = {
	default: unknown;
	/**
	 * Runs on the server before the component. At build time for a prerendered route. Why a method:
	 * a loader typed with `LoaderArgs<Path>` names its own params, and a method's parameter is
	 * bivariant, so the module still fits `route()`.
	 */
	// oxlint-disable-next-line typescript/method-signature-style -- the bivariance above is the point.
	loader?(args: { params: Params; search: unknown; request: Request; url: URL }): unknown;
	/**
	 * Handles a POST to the route, with or without client JavaScript. Return a `Response` to redirect.
	 * `formData` is the parsed body of an `application/x-www-form-urlencoded` or `multipart/form-data`
	 * post. For another body, such as JSON or a native `text/plain` form, it is empty: read the body
	 * from `request`. A method for the same reason as `loader`.
	 */
	// oxlint-disable-next-line typescript/method-signature-style -- the bivariance of `loader`.
	action?(args: { params: Params; request: Request; url: URL; formData: FormData }): unknown;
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
	/**
	 * The HTTP headers of the page's document, as React Router's `headers`: a function, or a record
	 * of headers. The deepest route that exports it wins. A prerendered page gets them once, at build
	 * time.
	 */
	headers?: ((args: HeadersArgs) => HeadersInit) | Record<string, string>;
	/** What a PPR shell shows in place of a `dynamic` route until it streams in. A `"use client"` component. */
	HydrateFallback?: unknown;
};

/**
 * What a route's `headers` gets, as React Router's `Route.HeadersArgs`. Each is empty when it does
 * not apply, such as `loaderHeaders` at build time.
 *
 * @example
 * export function headers({ parentHeaders }: HeadersArgs) {
 *   return { ...Object.fromEntries(parentHeaders), "cache-control": "max-age=60" };
 * }
 */
export type HeadersArgs = {
	/** The headers that this route's loader set with `data()`. */
	loaderHeaders: Headers;
	/** The headers of the nearest parent route's `headers`, or of its parent's, and so on. */
	parentHeaders: Headers;
	/** The headers that the page's action set with `data()`. */
	actionHeaders: Headers;
	/** The headers of a `Response` that this route's loader or the action threw. */
	errorHeaders: Headers;
};

export type MetaDescriptor = Record<string, unknown>;

/** The params of a page's path pattern. With no path, such as for a layout, any params. */
type ParamsAt<Path extends string> = [Path] extends [never] ? Params : PathParams<Path>;

/**
 * What a server route's `loader` gets, as React Router's `Route.LoaderArgs`. Name a page's path
 * pattern to type `params` and `search` from the registered route table. With no path, as for a
 * layout, `params` is any params and `search` is the raw search params.
 *
 * @example
 * export async function loader({ params, search }: LoaderArgs<"/endpoints/:endpointId">) {}
 */
export type LoaderArgs<Path extends RoutePath = never> = {
	params: ParamsAt<Path>;
	/** The search params, validated by the page's `search` schema. */
	search: [Path] extends [never] ? SearchRecord : SearchOutput<Path>;
	request: Request;
	url: URL;
};

/**
 * What a server route's `action` gets, as React Router's `Route.ActionArgs`. Name a page's path
 * pattern to type `params`.
 *
 * @example
 * export async function action({ params, formData }: ActionArgs<"/endpoints/:endpointId">) {}
 */
export type ActionArgs<Path extends RoutePath = never> = {
	params: ParamsAt<Path>;
	request: Request;
	url: URL;
	/** The parsed body of a URL-encoded or multipart post. Empty for another body: read `request`. */
	formData: FormData;
};

/**
 * The value that a page gets from a loader or action: `data()` unwrapped, a `Response` left out.
 * Why React Router's shape too: a module that imports `data` from `react-router` gets ebi's `data()`
 * through the alias, but TypeScript reads React Router's type.
 */
type RouteValue<Fn> = Fn extends (...args: never[]) => infer Result
	? Awaited<Result> extends infer Value
		? Exclude<
				Value extends DataWithResponseInit<infer Inner>
					? Inner
					: Value extends { type: "DataWithResponseInit"; data: infer Inner }
						? Inner
						: Value,
				Response
			>
		: never
	: undefined;

/**
 * The props of a server route's component, as React Router's `Route.ComponentProps`. The types of
 * `loaderData` and `actionData` come from the module's `loader` and `action`. Name a page's path
 * pattern to type `params`.
 *
 * @example
 * export default function Endpoint({ loaderData }: RouteProps<typeof import("./endpoint")>) {}
 */
export type RouteProps<Module, Path extends RoutePath = never> = {
	params: ParamsAt<Path>;
	loaderData: Module extends { loader: infer Loader } ? RouteValue<Loader> : undefined;
	/** `undefined` until the route's action answers. */
	actionData: (Module extends { action: infer Action } ? RouteValue<Action> : never) | undefined;
};

/** The arguments of a resource route's `loader` and `action`. */
export type ResourceArgs<RouteParams = Params> = {
	params: RouteParams;
	request: Request;
	url: URL;
};

/**
 * The module of a resource route. `loader` answers GET and HEAD; `action` answers every other
 * method. Each returns a `Response`, which goes to the client as is.
 */
export type ResourceModule<RouteParams = Params> = {
	loader?: (args: ResourceArgs<RouteParams>) => Response | Promise<Response>;
	action?: (args: ResourceArgs<RouteParams>) => Response | Promise<Response>;
};

export type ClientRouteModule = { default: unknown; ErrorBoundary?: unknown; handle?: unknown };

/**
 * What a build knows about a route module that it dropped, such as the names that it exports. The
 * rsc build writes it in place of a client module's import when it can read the module.
 */
export type ModuleFacts = { exports: readonly string[] };

/** Whether a route option is the facts of a dropped module. */
export function isModuleFacts(value: unknown): value is ModuleFacts {
	return typeof value === "object" && value != null && Array.isArray(Reflect.get(value, "exports"));
}

/**
 * The names that a route's `side` module exports, when the build wrote them, or `undefined`. Why one
 * function: a `module` route (#121) keeps the client half's facts in another place.
 */
export function routeExports(item: RouteDef, side: "client"): readonly string[] | undefined {
	const value = item[side];
	return isModuleFacts(value) ? value.exports : undefined;
}

export type RouteDef = {
	id: string;
	/** The absolute pattern of a page, such as `/endpoints/:id`. A layout has none. */
	path?: string;
	/** `"resource"` for a route that answers with a `Response` and renders nothing. See `resource()`. */
	kind?: "resource";
	/** A server route or layout. `true` in the ssr and client builds. */
	server?: (() => Promise<ServerRouteModule>) | true;
	/**
	 * A client route: the browser renders it, so a navigation to it needs no server payload. In the
	 * rsc build, the module's `ModuleFacts` when the build can read them, or `true`.
	 */
	client?: (() => Promise<ClientRouteModule>) | true | ModuleFacts;
	/**
	 * The queries to warm on intent and to stream into the document on the first load.
	 * Why a method: each route types its own params, and a method's parameter is bivariant, so a
	 * typed route still fits `RouteDef`.
	 */
	// oxlint-disable-next-line typescript/method-signature-style -- the bivariance above is the point.
	prefetch?(args: PrefetchArgs): void | Promise<void>;
	/** A Standard Schema (zod, valibot, …) for the page's search params. Pages only. */
	search?: StandardSchemaV1;
	/** Prerender at build time. A page with dynamic holes gets a partial prerender (PPR) shell. */
	prerender?: boolean;
	/**
	 * Render the segment for each request, as a hole of a PPR shell. The build runs no loader and no
	 * `meta` of the segment, and puts its `HydrateFallback` into the shell. A request sends the shell
	 * at once, then runs the loaders of its `dynamic` segments and streams them in. The loaders of the
	 * other segments of a PPR page ran once, at build: their output is in the shell for each visitor.
	 */
	dynamic?: boolean;
	/** The server's time budget for streamed queries on a document load. After it, the client resumes them. */
	queryTimeoutMs?: number;
	/**
	 * `false`: hover, focus, and touch do not prefetch the page's payload or run its `prefetch`, so
	 * its loader runs only on the click. A client route still loads its module. Pages only.
	 */
	intent?: false;
	children?: readonly RouteDef[];
};

/** The search params that a page reads: its schema's output, else a `SearchRecord`. */
type SearchOf<Schema> = Schema extends StandardSchemaV1 ? InferOutput<Schema> : SearchRecord;

type CommonOptions = Pick<
	RouteDef,
	"server" | "client" | "prerender" | "dynamic" | "queryTimeoutMs"
>;

/** The options of `route()`, typed by the page's path and search schema. */
export type RouteOptions<Path extends string, Schema> = CommonOptions &
	Pick<RouteDef, "intent"> & {
		search?: Schema;
		prefetch?: (args: PrefetchArgs<PathParams<Path>, SearchOf<Schema>>) => void;
	};

/** The options of `layout()`. A layout has no params and no search schema of its own. */
export type LayoutOptions = CommonOptions & {
	/** Pages only. Why `never`: a spread object must not set it on a layout either. */
	intent?: never;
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

/** A resource route, with its id and path in its type, for typed links. */
export type ResourceRoute<Id extends string, Path extends string> = RouteDef & {
	readonly id: Id;
	readonly path: Path;
	readonly kind: "resource";
	readonly search?: undefined;
	readonly children?: undefined;
};

/**
 * A resource route: a URL that answers with the `Response` of its module, such as a feed, a sitemap,
 * a token endpoint, or an API proxy. It renders no layout and sends no payload. The router loads it
 * as a document. With `prerender: true`, the build writes the GET body to the client build.
 *
 * @example
 * resource("sitemap", "/sitemap.xml", { server: () => import("./sitemap.ts"), prerender: true });
 */
export function resource<const Id extends string, const Path extends string>(
	id: Id,
	path: Path,
	options: {
		server: () => Promise<ResourceModule<PathParams<Path>>>;
		prerender?: boolean;
		/** Pages only. */
		intent?: never;
	},
): ResourceRoute<Id, Path> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the module type keeps the typed params; `RouteDef` widens them at run time only.
	return { id, path, kind: "resource", ...options } as unknown as ResourceRoute<Id, Path>;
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

/** Matches a path, with an optional query string, to the chain of segments that renders it. */
export type Matcher = (path: string) => readonly Match[] | undefined;

/** One page, compiled: its layouts' matches, its pattern split into parts, and the name of each param. */
type CompiledPage = {
	route: RouteDef;
	parents: readonly Match[];
	parts: readonly string[];
	/** The param name of each part, or `null` for a part that must equal the segment. */
	names: readonly (string | null)[];
	splat: boolean;
	/**
	 * Whether the page's segment key holds the sorted query. A page with a `search` schema reads the
	 * query, and so does a dynamic server page: its `loader` gets the URL. A prerendered page (and a
	 * PPR shell) has one file for each path, and a client route reads the query in the browser.
	 */
	keysQuery: boolean;
	/** For a static page: the whole chain for its own pathname with no query, built once. */
	chain?: readonly Match[];
};

/** Why frozen: a static hit returns one shared chain, so a caller that changed it would change it for each later match. */
const NO_PARAMS: Params = Object.freeze({});

/** The segments of a path, with no empty ones: `//a/` has one. */
function segmentsOf(path: string): string[] {
	return path.split("/").filter((part) => part !== "");
}

/** The last path segment of a navigation payload's URL, as in `/blog/a/_ebi`. No route may use it. */
export const PAYLOAD_SEGMENT = "_ebi";
/** The search param that names each segment that a navigation payload must hold. */
export const PAYLOAD_KEY = "_ebi_key";

function compilePage(item: RouteDef & { path: string }, parents: readonly Match[]): CompiledPage {
	const parts = segmentsOf(item.path);
	const splat = parts.at(-1) === "*";
	const names = parts.map((part, index) => {
		if (splat && index === parts.length - 1) {
			return "*";
		}
		return part.startsWith(":") ? part.slice(1) : null;
	});
	const keysQuery =
		item.search != null ||
		(item.server != null && item.kind !== "resource" && item.prerender !== true);
	const page: CompiledPage = { route: item, parents, parts, names, splat, keysQuery };
	if (names.every((name) => name == null)) {
		const key = `${item.id}@/${parts.join("/")}`;
		page.chain = Object.freeze([
			...parents,
			Object.freeze({ route: item, params: NO_PARAMS, key }),
		]);
	}
	return page;
}

/**
 * Each character that the URL parser writes as an escape in a path, such as the `é` of `/café`. Why
 * not half of a surrogate pair (`\p{Cs}`): `encodeURIComponent` throws on it, and no request has it.
 */
const REQUEST_ESCAPES = /[^!-~\p{Cs}]|["#<>?^`{}]/gu;

/**
 * A route path in the spelling of a request: a browser and `new URL().pathname` give `/caf%C3%A9`
 * for `/café`. It keeps an escape that the path has, so `/%7Eana` and `/~ana` stay two paths.
 *
 * @example
 * requestSpelling("/café/:dish"); // => "/caf%C3%A9/:dish"
 */
export function requestSpelling(path: string): string {
	return path.replaceAll(REQUEST_ESCAPES, encodeURIComponent);
}

/** Whether a page's pattern can match a path with `count` segments. */
function fits(page: CompiledPage, count: number): boolean {
	return page.splat ? count >= page.parts.length - 1 : page.parts.length === count;
}

/** What one scan of a pathname finds. `decode` is `String` for a path with no `%`. */
type PathShape = {
	/** The path with one slash before each segment and none at the end. */
	normal: string;
	count: number;
	/** The first segment, or `undefined` for `/`. */
	head: string | undefined;
	decode: (segment: string) => string;
};

/**
 * Scans a pathname one time: it counts the segments and finds whether the path is in normal form
 * and has an escape. Most paths are normal, so they cost no allocation but the first segment. Why
 * `String` for a path with no `%`: `decodeURIComponent` costs more than the rest of a match.
 */
function pathShape(pathname: string): PathShape {
	let count = 0;
	let escaped = false;
	let isNormal = pathname.codePointAt(0) === 47;
	let previous = 0;
	for (let index = 0; index < pathname.length; index++) {
		const code = pathname.codePointAt(index);
		if (code === 47) {
			isNormal &&= previous !== 47;
			count++;
		} else if (code === 37) {
			escaped = true;
		}
		previous = code ?? 0;
	}
	let normal = pathname;
	if (!isNormal || (pathname.length > 1 && previous === 47)) {
		const segments = segmentsOf(pathname);
		normal = `/${segments.join("/")}`;
		count = segments.length;
	} else if (pathname === "/") {
		count = 0;
	}
	const slash = normal.indexOf("/", 1);
	const head = count === 0 ? undefined : normal.slice(1, slash === -1 ? normal.length : slash);
	return { normal, count, head, decode: escaped ? decodeURIComponent : String };
}

/**
 * The params of a normal pathname (one slash before each segment, none at the end) that a dynamic
 * page matches, or `undefined`. The caller checked the segment count. Why no split: it walks the
 * pathname by index, so a page that does not match costs no allocation.
 */
function matchParts(
	page: CompiledPage,
	{ normal: pathname, decode }: PathShape,
): Params | undefined {
	const { parts, names } = page;
	// Why two passes: a URL that a static part rejects must not reach `decodeURIComponent`, which throws on bad input.
	let start = 1;
	for (let index = 0; index < parts.length; index++) {
		const part = parts[index] ?? "";
		if (names[index] == null) {
			const end = start + part.length;
			if (
				!pathname.startsWith(part, start) ||
				(end !== pathname.length && pathname.codePointAt(end) !== 47)
			) {
				return undefined;
			}
			start = end + 1;
		} else {
			const end = pathname.indexOf("/", start);
			start = end === -1 ? pathname.length + 1 : end + 1;
		}
	}
	const params: Params = {};
	start = 1;
	for (let index = 0; index < parts.length; index++) {
		const name = names[index];
		const end = pathname.indexOf("/", start);
		const stop = end === -1 ? pathname.length : end;
		if (page.splat && index === parts.length - 1) {
			// Why one decode for the rest: an escape never spans a `/`, so it equals a decode of each segment.
			params["*"] = start > pathname.length ? "" : decode(pathname.slice(start));
		} else if (name != null) {
			params[name] = decode(pathname.slice(start, stop));
		}
		start = stop + 1;
	}
	return params;
}

/**
 * The pages that can match one segment count, found by the first segment of a URL: `first` holds,
 * for each literal first part, the pages with that first part or a param there; `rest` holds the
 * pages with a param there. Each list keeps definition order.
 */
type Bucket = { first: Map<string, readonly CompiledPage[]>; rest: readonly CompiledPage[] };

function bucket(pages: readonly CompiledPage[]): Bucket {
	const literal = (page: CompiledPage): string | undefined =>
		page.names[0] == null ? page.parts[0] : undefined;
	const rest = pages.filter((page) => literal(page) == null);
	const first = new Map<string, readonly CompiledPage[]>();
	for (const page of pages) {
		const head = literal(page);
		if (head != null && !first.has(head)) {
			first.set(
				head,
				pages.filter((candidate) => {
					const other = literal(candidate);
					return other == null || other === head;
				}),
			);
		}
	}
	return { first, rest };
}

/** The query in sorted order, with its `?`, or `""` when it has no params. */
function sortedSearch(query: string): string {
	const sorted = new URLSearchParams(query);
	if (sorted.size === 0) {
		return "";
	}
	sorted.sort();
	return `?${sorted.toString()}`;
}

/**
 * Compiles the route table into a matcher. Call it once, at module scope: the matcher finds a
 * static page with one `Map` lookup, and a page with params only among the pages whose pattern
 * has the URL's segment count. The first page in definition order still wins, because the
 * compile drops each static page that an earlier pattern also matches.
 *
 * @example
 * const match = compileRoutes(routes);
 * match("/endpoints/ep_1")?.map((item) => item.key); // => ["root", "shell", "endpoint@/endpoints/ep_1"]
 */
export function compileRoutes(routes: readonly RouteDef[]): Matcher {
	const pages: CompiledPage[] = [];
	const visit = (list: readonly RouteDef[], parents: readonly Match[]): void => {
		for (const item of list) {
			if (item.children != null) {
				const self = Object.freeze({ route: item, params: NO_PARAMS, key: item.id });
				visit(item.children, Object.freeze([...parents, self]));
			} else if (item.path != null) {
				const page = compilePage({ ...item, path: item.path }, parents);
				pages.push(page);
				// Why a copy: the lookup matches a static part by its characters, and a request spells
				// `/café` as `/caf%C3%A9`. The copy is beside its page, so the order of the table still
				// decides, and it keeps the page's chain, so both spellings give one segment key. Why at
				// compile time: a lookup then does no more work.
				const parts = segmentsOf(requestSpelling(item.path));
				// Why the check: the name of a param is in no request, so its spelling makes no new pattern.
				if (parts.some((part, index) => page.names[index] == null && part !== page.parts[index])) {
					pages.push({ ...page, parts });
				}
			}
		}
	};
	visit(routes, []);

	// Why the check of earlier pages: the first page in definition order wins, so a static path that
	// an earlier pattern also matches goes to that pattern, and the lookup must not find it.
	const statics = new Map<string, CompiledPage>();
	for (const [index, page] of pages.entries()) {
		const shape = pathShape(`/${page.parts.join("/")}`);
		const shadowed = pages
			.slice(0, index)
			.some((earlier) => fits(earlier, shape.count) && matchParts(earlier, shape) != null);
		if (page.chain != null && !shadowed) {
			statics.set(shape.normal, page);
		}
	}
	// Why buckets: a URL with `n` segments tries only the patterns that can match `n` segments, and
	// of those only the ones whose first part can match its first segment, in definition order. A
	// count past the longest pattern tries the splats.
	const dynamics = pages.filter((page) => page.chain == null);
	const maxCount = Math.max(0, ...dynamics.map((page) => page.parts.length));
	const byCount = Array.from({ length: maxCount + 1 }, (_, count) =>
		bucket(dynamics.filter((page) => fits(page, count))),
	);
	const splats = bucket(dynamics.filter((page) => page.splat));

	/** A page and its params for a pathname that is not an exact static path, or `undefined`. */
	const findPage = (pathname: string): { page: CompiledPage; params: Params } | undefined => {
		const shape = pathShape(pathname);
		const page = shape.normal === pathname ? undefined : statics.get(shape.normal);
		if (page != null) {
			return { page, params: NO_PARAMS };
		}
		const { first, rest } = byCount[shape.count] ?? splats;
		for (const candidate of shape.head == null ? rest : (first.get(shape.head) ?? rest)) {
			const params = matchParts(candidate, shape);
			if (params != null) {
				return { page: candidate, params };
			}
		}
		return undefined;
	};

	return (path) => {
		const fragment = path.indexOf("#");
		const beforeHash = fragment === -1 ? path : path.slice(0, fragment);
		const mark = beforeHash.indexOf("?");
		const pathname = mark === -1 ? beforeHash : beforeHash.slice(0, mark);
		const query = mark === -1 ? "" : beforeHash.slice(mark + 1);
		const exact = statics.get(pathname);
		if (exact?.chain != null && (query === "" || !exact.keysQuery)) {
			return exact.chain;
		}
		const found = exact == null ? findPage(pathname) : { page: exact, params: NO_PARAMS };
		if (found == null) {
			return;
		}
		const { page, params } = found;
		const search = page.keysQuery && query !== "" ? sortedSearch(query) : "";
		// Why the key of the chain for an exact static path: a request can spell the path another way,
		// and the server leaves out an empty query, so both sides must name one segment.
		const key = exact?.chain?.at(-1)?.key ?? `${page.route.id}@${pathname}`;
		return [...page.parents, { route: page.route, params, key: key + search }];
	};
}

/**
 * The chain of segments (each layout, then the page) that renders a path, or `undefined`. The path
 * may have a query string. A page with a `search` schema, and a server page that is not prerendered,
 * keys its segment by the sorted query too, so each query gets its own payload. A prerendered page
 * and a client page ignore it. It compiles the table on each call: a hot path
 * calls `compileRoutes` once and keeps the matcher.
 *
 * @example
 * matchRoutes(routes, "/endpoints/ep_1")?.map((match) => match.key); // => ["root", "shell", "endpoint@/endpoints/ep_1"]
 */
export function matchRoutes(
	routes: readonly RouteDef[],
	path: string,
): readonly Match[] | undefined {
	return compileRoutes(routes)(path);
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

/**
 * Whether a path pattern has a param, by the rule of the matcher: a part that starts with `:`, or
 * a splat (`*`) at its end. A `:` inside a part, such as in `/C:/docs`, is plain text.
 *
 * @example
 * hasParams("/docs/*"); // => true
 */
export function hasParams(path: string): boolean {
	const parts = segmentsOf(path);
	return parts.at(-1) === "*" || parts.some((part) => part.startsWith(":"));
}

/** Each pathname to prerender: the pages with `prerender` and no params. */
export function staticPaths(routes: readonly RouteDef[]): string[] {
	const paths: string[] = [];
	for (const candidate of walkRoutes(routes)) {
		if (candidate.prerender === true && candidate.path != null && !hasParams(candidate.path)) {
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
	/** The route's `meta` tags but JSON-LD. The router renders the page's tags into the head. */
	head?: readonly MetaDescriptor[] | undefined;
	/**
	 * The route is `dynamic`. The router renders the segment in a Suspense boundary with `fallback`,
	 * a client reference to its `HydrateFallback`. `pending` marks the build's segment, which waits
	 * there, so the PPR shell shows the fallback. `redirect` is a redirect of its loader after the
	 * shell went out. `errorPage` renders ebi's error in the hole, for its loader's error and for an
	 * error that its render throws, when no route boundary is in it. Its
	 * loader data is only for the routes in it (see `useRouteLoaderData`).
	 */
	dynamic?:
		| {
				fallback?: unknown;
				pending?: true;
				redirect?: { to: string; reload: boolean };
				errorPage?: true;
		  }
		| undefined;
};

export type QueryEntry =
	| { key: readonly unknown[]; ok: true; data: unknown; at: number }
	| { key: readonly unknown[]; ok: false; late?: Promise<unknown> };

/**
 * The streamed queries of one route of a document. Why the id from the server: the browser's route
 * table cannot tell whether a `prefetch` that it imports is defined.
 */
export type RouteQueries = {
	id: string;
	entries: Promise<QueryEntry[]>;
	/**
	 * How `entries` ended, as a promise that does not reject. The router sets it one time. Why on
	 * this object: a render must read the same promise each time, and a table of them costs more.
	 */
	settled?: Promise<QueriesSettled>;
};

/** How a route's streamed queries ended: their entries, or the error of the route's `prefetch`. */
export type QueriesSettled = readonly QueryEntry[] | { error: unknown };

/** The answer to a navigation or a form submit: the segments the client lacks, or a redirect. */
export type NavPayload = {
	segments: Segment[];
	redirect?: string;
	/** The redirect needs a document load, as from React Router's `redirectDocument`. */
	reload?: boolean;
	actionData?: unknown;
	/** The action succeeded, so the page runs its loaders again, as in React Router. */
	revalidate?: boolean;
};

/** The payload of a document: every segment of the page, plus its streamed queries. */
export type Payload = NavPayload & {
	/** The page route and its params, so the client can rebuild its matches and seed queries. */
	leaf: { id: string; params: Params };
	url: string;
	/**
	 * The streamed queries of each route of the page that declares some, layouts first. In a PPR
	 * shell they never settle, so the first route that declares queries is a dynamic hole.
	 */
	queries?: RouteQueries[] | null;
	/**
	 * Where the browser fetches static segment files: the build's own directory. Why in the payload
	 * and not in the client code: the directory changes on each build, and a client chunk that held it
	 * would get a new hash on each build, with each chunk that imports it.
	 */
	segmentDirectory: string;
};

/**
 * What a request sends in place of a document's Flight data when the document takes its layouts
 * from the build: the page's route, the key of its segment, and the URL. Why no Flight: the request
 * then renders nothing to Flight, and the server and the browser build the page's segment from
 * these values.
 *
 * `sent` and `queried` are present when a route of the page declares queries. `queried` has the id
 * of each such route, layouts first. A later script of the document pushes one item to `sent`: the
 * JSON text of the queries, one list for each id, or 0 when JSON cannot hold them and the
 * document's Flight data has them.
 *
 * `heads` is present when the request's document tags are not the build's: the `head` of each
 * layout, outer layout first, with `null` for a layout that has none.
 */
export type BuiltPage = {
	leaf: Payload["leaf"];
	key: string;
	url: string;
	sent?: (string | 0)[] | undefined;
	queried?: string[] | undefined;
	heads?: (readonly MetaDescriptor[] | null)[] | undefined;
	/**
	 * The place of each segment that the request renders, such as a `dynamic` layout. The document's
	 * Flight data then holds a `HoleData` with those segments, and the build's document gives the
	 * others. Absent when the request renders no segment.
	 */
	holes?: number[] | undefined;
	/** The page is a client route: the server and the browser build its segment from `leaf`. */
	client?: true | undefined;
};

/**
 * The Flight data of a document with holes (see `BuiltPage`): the request's segments, and the
 * queries of each route of the page that declares some. Each route waits for its own queries in its
 * segment. So a hole waits only for the queries of the routes inside it, and a route above each
 * hole waits for its own as in each other document.
 */
export type HoleData = {
	segments: Promise<Segment[]>;
	queries: RouteQueries[] | null;
};

/**
 * What a document sends in place of Flight data when JSON holds its whole payload, such as a page
 * whose routes are all client routes. Why: the request then renders once, to HTML, and does not
 * render Flight and decode it again. The server and the browser build the payload from this value.
 * `sent` and `queried` are as in `BuiltPage`.
 */
export type DataPage = Pick<Payload, "leaf" | "url" | "segmentDirectory"> & {
	segments: Pick<Segment, "id" | "key" | "data" | "error" | "head">[];
	sent?: (string | 0)[] | undefined;
	queried?: string[] | undefined;
};

/** The global with the `DataPage` of a document. */
export const DATA_PAGE = "__EBI_DATA";

/** The global with the Flight text of the build's document, which holds the layouts of a `BuiltPage`. */
export const BUILT_DOCUMENT = "__EBI_BUILT";
/** The global with the `BuiltPage` of a document. */
export const BUILT_PAGE = "__EBI_PAGE";

/**
 * The files of the client build that a document asks the browser for with its HTML, as URLs: the
 * entry with each chunk that it imports, and for each client route, by its id, the chunks and the
 * styles of its module and of its `prefetch`. A route's list leaves out the entry's chunks.
 */
export type Preloads = {
	entry: readonly string[];
	routes: Readonly<Record<string, { js: readonly string[]; css: readonly string[] }>>;
};
