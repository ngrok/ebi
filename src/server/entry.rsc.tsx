// The rsc environment entry: documents, segment payloads, actions, and the build-time prerender.
import { prerender as prerenderFlight } from "@vitejs/plugin-rsc/rsc/static";
import { renderToReadableStream } from "@vitejs/plugin-rsc/rsc/server";
import { isbot } from "isbot";
import type { ComponentType, ReactElement } from "react";
import type { PostponedState } from "react-dom/static";
// Why a static import: the build writes the manifest before the server starts, so the server reads it
// once, when it loads. In development, the module is empty.
import pprManifest from "virtual:ebi/ppr-manifest";
import routes, { allowedActionOrigins, segmentDirectory } from "virtual:ebi/routes";

import { ClientRoute, RouteData } from "../client/router.js";
import { EbiError, errors, setErrorCatalog } from "../core/errors.js";
import {
	errorDigest,
	isRedirect,
	routeErrorOf,
	SERVER_ERROR_DIGEST,
	statusOf,
} from "../core/route-error.js";
import type { RouteErrorValue } from "../core/route-error.js";
import {
	compileRoutes,
	hasParams,
	PAYLOAD_KEY,
	PAYLOAD_SEGMENT,
	RELOAD_DOCUMENT_HEADER,
	SEGMENT_FULL,
	SEGMENT_PARTIAL,
	segmentFile,
	staticPaths,
	walkRoutes,
} from "../core/routes.js";
import type {
	Match,
	MetaDescriptor,
	NavPayload,
	Payload,
	QueryEntry,
	ResourceModule,
	RouteDef,
	Segment,
	ServerRouteModule,
} from "../core/routes.js";
import { routeSearch } from "../core/href.js";
import { validateRoutes } from "../core/manifest.js";
import { isAllowedOrigin } from "../core/origin.js";
import { routeQueries } from "../query/stream.js";
import { devErrorDocument } from "./dev-error.js";
import type { prerenderHtml, renderHtml, resumeHtml } from "./entry.ssr.js";
import { addResponseInit, isPrerendering, loaderParams, scope } from "./request.js";
import { isData } from "../core/data.js";

setErrorCatalog(errors);

type Ssr = {
	renderHtml: typeof renderHtml;
	prerenderHtml: typeof prerenderHtml;
	resumeHtml: typeof resumeHtml;
};
let ssrModule: Promise<Ssr> | undefined;
async function ssr(): Promise<Ssr> {
	// Why one load in production: each `import()` resolves its specifier again, also for a module that
	// is already loaded. In development, the module can change after each save.
	if (import.meta.env.DEV) {
		return import.meta.viteRsc.loadModule<Ssr>("ssr", "index");
	}
	ssrModule ??= import.meta.viteRsc.loadModule<Ssr>("ssr", "index");
	return ssrModule;
}

const serverModules = new WeakMap<() => Promise<unknown>, Promise<unknown>>();
/**
 * The module of a route's `server` function, loaded once in production. Why: as for `ssr()`, each
 * `import()` resolves its specifier again. In development, an edit gives a new module.
 */
async function serverModule<Module>(load: () => Promise<Module>): Promise<Module> {
	if (import.meta.env.DEV) {
		return load();
	}
	let module = serverModules.get(load);
	if (module == null) {
		module = load();
		serverModules.set(load, module);
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the map keys each promise by the function that made it.
	return module as Promise<Module>;
}

/**
 * `placeholder` stands in for the nonce in `prelude`: each request puts its own nonce there. `null`
 * for a page with holes and no shell: each request renders it.
 */
export type PprManifest = Record<
	string,
	{
		prelude: string;
		postponed: string;
		placeholder: string;
		/**
		 * What the layouts got in the render that made the shell. Absent when JSON does not hold a tag's
		 * value as it is, so a request cannot compare its tags with them. See `shellUse`.
		 */
		layouts?: LayoutInputs | undefined;
		/**
		 * The Flight text of the render that made the shell, when a request can take its layouts from
		 * it. See `shellUse`.
		 */
		flight?: string | undefined;
	} | null
>;

/**
 * What the layouts of a document got from their loaders and their `meta`, as text that a request
 * compares with the build's.
 *
 * `data` has one letter for each layout: `u` for `undefined`, `n` for `null`, and `d` for data. Why
 * `u` and `n` apart: `useRouteLoaderData` returns the value. `meta` is the JSON of each layout's
 * tags.
 */
type LayoutInputs = { data: string; meta: string };

/**
 * What the `meta` of each rendered segment returned. Why apart from the segment: Flight sends each
 * field of a segment, and a segment holds its JSON-LD only as an element. The map keeps an entry
 * only as long as its segment.
 */
const segmentMeta = new WeakMap<Segment, readonly MetaDescriptor[]>();

/** Whether JSON holds a value as it is. It does not hold a `bigint`, `undefined`, or a `Date`. */
function isJson(value: unknown): boolean {
	if (typeof value === "string" || typeof value === "boolean") {
		return true;
	}
	if (typeof value === "number") {
		return Number.isFinite(value);
	}
	if (typeof value !== "object") {
		return false;
	}
	// Why `null` only: the type of `undefined` is not `object`.
	if (value == null) {
		return true;
	}
	if (Array.isArray(value)) {
		return value.every((item) => isJson(item));
	}
	const prototype: unknown = Object.getPrototypeOf(value);
	return (
		(prototype == null || prototype === Object.prototype) &&
		Object.values(value).every((item) => isJson(item))
	);
}

/**
 * The inputs of a document's layouts, or `undefined` when JSON does not hold a tag's value as it is,
 * such as a `bigint`. Why: two values that differ must never give the same text.
 */
function layoutInputs(payload: Payload): LayoutInputs | undefined {
	const layouts = payload.segments.slice(0, -1);
	const tags = layouts.map((layout) => segmentMeta.get(layout) ?? null);
	if (!isJson(tags)) {
		return undefined;
	}
	const data = layouts.map((layout) => {
		// oxlint-disable-next-line ebi/prefer-null-check -- `undefined` and `null` differ here: `useRouteLoaderData` returns the value.
		if (layout.data === undefined) {
			return "u";
		}
		return layout.data == null ? "n" : "d";
	});
	return { data: data.join(""), meta: JSON.stringify(tags) };
}

/**
 * How a request uses the shell of its page:
 * - `"built"`: it resumes the shell and takes its layouts from the build's Flight text. The request
 *   then renders no layout to Flight.
 * - `"render"`: it resumes the shell and renders its layouts.
 * - `"stale"`: it renders the whole document, because the shell's HTML holds tags of a layout that
 *   this request must not send. Why: a crawler reads the HTML, such as a `robots` tag.
 *
 * Why `"built"` is correct: the text is the Flight of the render that made the shell's HTML, so the
 * two hold the same output, such as each `useId`. The build stored it only when no layout has a
 * `dynamic()` hole, reads `nonce()`, or has loader data, so it holds no value of a request. Each
 * loader and each `meta` still runs on each request, and a layout that gets other data than at build
 * time renders for the request.
 */
function shellUse(
	shell: NonNullable<PprManifest[string]>,
	payload: Payload,
): "built" | "render" | "stale" {
	// The build could not write its tags as text. The request resumes the shell, as before.
	if (shell.layouts == null) {
		return "render";
	}
	const inputs = layoutInputs(payload);
	if (inputs?.meta !== shell.layouts.meta) {
		return "stale";
	}
	return shell.flight != null && inputs.data === shell.layouts.data ? "built" : "render";
}

/**
 * The error of a bad route table, in development. Why not thrown there: the handler renders it as a
 * page that reloads after the fix. In a build, the plugin loads this entry to prerender, so the
 * throw stops the build.
 */
let tableError: EbiError | undefined;
try {
	validateRoutes(routes);
} catch (error) {
	if (!import.meta.env.DEV || !(error instanceof EbiError)) {
		throw error;
	}
	tableError = error;
}

/** The compiled route table. Each request matches with it and parses no pattern. */
const findMatches = compileRoutes(routes);

/** The server's default time budget for a page's streamed queries on a document load. */
const QUERY_BUDGET_MS = 300;

/**
 * A JSON-LD descriptor as a script in the page. Why here: the router renders each other `meta` tag
 * into the head, and React puts no `<script>` in the head.
 */
function jsonLdElement(descriptor: MetaDescriptor, index: number): ReactElement | null {
	if (!("script:ld+json" in descriptor)) {
		return null;
	}
	return (
		<script
			key={index}
			type="application/ld+json"
			// oxlint-disable-next-line react/no-danger -- JSON-LD must be raw JSON; `JSON.stringify` output holds no markup that could close the tag except `</`, which we escape.
			dangerouslySetInnerHTML={{
				__html: JSON.stringify(descriptor["script:ld+json"]).replaceAll("</", String.raw`<\/`),
			}}
		/>
	);
}

type ServerComponent = ComponentType<{
	params: Match["params"];
	loaderData: unknown;
	actionData: unknown;
}>;

/** Whether a value is a `"use client"` export, which the browser can render. */
function isClientReference(value: unknown): boolean {
	return (
		typeof value === "function" &&
		"$$typeof" in value &&
		value.$$typeof === Symbol.for("react.client.reference")
	);
}

/**
 * Throws when a server route module exports an `ErrorBoundary` or a `handle` that the browser
 * cannot receive. Both must come from a `"use client"` module, so Flight sends a client reference.
 */
function checkServerModule(route: RouteDef, module: ServerRouteModule): void {
	if (module.ErrorBoundary != null && !isClientReference(module.ErrorBoundary)) {
		throw new EbiError({ code: "EBI_ERROR_BOUNDARY_NOT_CLIENT", detail: `route \`${route.id}\`` });
	}
	if (module.handle != null && !isClientReference(module.handle)) {
		throw new EbiError({ code: "EBI_HANDLE_NOT_CLIENT", detail: `route \`${route.id}\`` });
	}
}

/** Renders one segment. Server routes run their loader; client routes render a reference the browser can build itself. */
async function renderSegment({
	match,
	url,
	request,
	actionData,
	actionError,
	sample = false,
}: {
	match: Match;
	url: URL;
	request: Request;
	actionData?: unknown;
	/** What the action threw, other than a redirect. The segment renders it as its error. */
	actionError?: { thrown: unknown } | undefined;
	/** Whether the params are stand-ins of the build. A loader that reads one fails the build. */
	sample?: boolean;
}): Promise<Segment> {
	const { route, params, key } = match;
	if (route.client != null) {
		const segment = { id: route.id, key, element: <ClientRoute id={route.id} params={params} /> };
		// Why check here: the browser renders a client route, but the server must send the 400 for
		// invalid search params before a PPR shell goes out with a 200.
		try {
			routeSearch(route, url.search);
		} catch (error) {
			return {
				...segment,
				element: null,
				error: routeErrorOf(error, { dev: import.meta.env.DEV }),
			};
		}
		return segment;
	}
	if (typeof route.server !== "function") {
		throw new EbiError({ code: "EBI_ROUTE_NO_MODULE", detail: `route \`${route.id}\`` });
	}
	const module = await serverModule(route.server);
	checkServerModule(route, module);
	const boundary = module.ErrorBoundary;
	/** The segment for a loader error. It logs a server error, and it fails a build. */
	const failed = (thrown: unknown): Segment => {
		if (isPrerendering()) {
			// Why: an `EbiError` has its own cause and fix.
			if (thrown instanceof EbiError) {
				throw thrown;
			}
			// oxlint-disable-next-line no-console -- the cause of the build error.
			console.error(thrown);
			throw new EbiError({ code: "EBI_PRERENDER_ROUTE_ERROR", detail: `route \`${route.id}\`` });
		}
		const error = routeErrorOf(thrown, { dev: import.meta.env.DEV });
		return {
			id: route.id,
			key,
			element: null,
			boundary,
			error: error.kind === "error" ? { ...error, digest: logServerError(thrown) } : error,
		};
	};
	if (actionError != null) {
		const { thrown } = actionError;
		if (!(thrown instanceof Response)) {
			return failed(thrown);
		}
		// Why here: the leaf's headers then go out after its layouts' headers.
		keepErrorHeaders(thrown, route);
		// Why a new `Response`: the error keeps only the status, not a `Location` for another body.
		return failed(new Response(null, { status: thrown.status, statusText: thrown.statusText }));
	}
	let loaderData: unknown;
	try {
		loaderData = await module.loader?.({
			params: sample ? loaderParams(params, route.id) : params,
			search: routeSearch(route, url.search),
			request,
			url,
		});
	} catch (error) {
		// A redirect goes to the handler. Each other error renders the nearest `ErrorBoundary`.
		if (isRedirect(error)) {
			throw error;
		}
		return failed(error);
	}
	if (isData(loaderData)) {
		addResponseInit(loaderData.init, `route \`${route.id}\``);
		loaderData = loaderData.data;
	}
	if (loaderData instanceof Response) {
		if (!isRedirect(loaderData)) {
			return failed(loaderData);
		}
		// oxlint-disable-next-line typescript/only-throw-error -- a returned `Response` is a redirect; the handler catches it and sends it.
		throw loaderData;
	}
	const meta = module.meta?.({
		loaderData,
		params,
		url,
		location: { pathname: url.pathname, search: url.search },
	});
	if (typeof module.default !== "function") {
		throw new EbiError({ code: "EBI_NOT_A_COMPONENT", detail: `route \`${route.id}\`` });
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `import()` in the route table loses the module type; the check above proves a function.
	const Component = module.default as ServerComponent;
	const segment: Segment = {
		id: route.id,
		key,
		boundary,
		data: loaderData,
		handle: module.handle,
		// Why a copy: Flight sends plain objects only, and `meta` can build one with no prototype.
		head: meta
			?.filter((descriptor) => !("script:ld+json" in descriptor))
			.map((descriptor) => Object.fromEntries(Object.entries(descriptor))),
		element: (
			<RouteData id={route.id} loaderData={loaderData} actionData={actionData}>
				{meta?.map((descriptor, index) => jsonLdElement(descriptor, index))}
				<Component params={params} loaderData={loaderData} actionData={actionData} />
			</RouteData>
		),
	};
	if (meta != null) {
		segmentMeta.set(segment, meta);
	}
	return segment;
}

/** The page's declared queries, with the route's time budget. */
// oxlint-disable-next-line typescript/promise-function-async -- `null` means the page declares no queries, so it has no hole to wait for.
function serverQueries(leaf: Match, search: string): Promise<QueryEntry[]> | null {
	const { route } = leaf;
	if (route.prefetch == null) {
		return null;
	}
	let parsed: unknown;
	try {
		parsed = routeSearch(leaf.route, search);
	} catch {
		// Invalid search params: the page's segment already carries the 400, so no query runs.
		return null;
	}
	return routeQueries({
		prefetch: (args) => {
			route.prefetch?.(args);
		},
		params: leaf.params,
		search: parsed,
		budgetMs: leaf.route.queryTimeoutMs ?? QUERY_BUDGET_MS,
	});
}

async function documentPayload({
	url,
	request,
	matches,
	leaf,
	actionData,
	actionError,
	prerendering = false,
	sample = false,
	resuming = false,
}: {
	url: URL;
	request: Request;
	matches: readonly Match[];
	leaf: Match;
	actionData?: unknown;
	actionError?: { thrown: unknown } | undefined;
	prerendering?: boolean;
	/** Whether the params of the leaf are stand-ins of the build. A layout has no params. */
	sample?: boolean;
	/** The request resumes a PPR shell. */
	resuming?: boolean;
}): Promise<Payload> {
	return {
		segments: await renderInOrder(matches, async (match) =>
			renderSegment({
				match,
				url,
				request,
				...(match === leaf && { actionData, actionError }),
				sample: sample && match === leaf,
			}),
		),
		leaf: { id: leaf.route.id, params: leaf.params },
		// Why none after an action's error: the page does not render, so its queries must not run. Why
		// none in a prerender: the build has no data, and the ssr side puts the hole in their place.
		queries: actionError == null && !prerendering ? serverQueries(leaf, url.search) : null,
		url: url.pathname + url.search,
		segmentDirectory,
		shell: prerendering || resuming,
	};
}

/**
 * Renders the segments at once, then adds the headers of their `data()` in route order, as
 * `addResponseInit` promises: a page's loader overrides its layout's, and its cookies go out last.
 * Why wait for each: a leaf's fast redirect must not drop the cookie of a slower layout. The first
 * failure in route order wins, so an outer redirect wins.
 */
async function renderInOrder(
	matches: readonly Match[],
	render: (match: Match) => Promise<Segment>,
): Promise<Segment[]> {
	const store = scope.getStore();
	if (store?.response == null) {
		return Promise.all(matches.map(async (match) => render(match)));
	}
	const runs = matches.map((match) => {
		const response: { headers: Headers; status?: number } = { headers: new Headers() };
		return { response, segment: scope.run({ ...store, response }, async () => render(match)) };
	});
	const settled = await Promise.allSettled(runs.map(async ({ segment }) => segment));
	for (const { response } of runs) {
		addResponseInit(response, "route data");
	}
	const segments: Segment[] = [];
	for (const result of settled) {
		if (result.status === "rejected") {
			throw result.reason;
		}
		segments.push(result.value);
	}
	return segments;
}

// Why `no-store` on each payload: it holds what the server rendered for one visitor, and the router
// keeps its own cache in memory. A prerendered segment is a file under the assets directory instead.
const flightHeaders = {
	"content-type": "text/x-component;charset=utf-8",
	"cache-control": "private, no-store",
};
const htmlHeaders = {
	"content-type": "text/html;charset=utf-8",
	"cache-control": "private, no-store",
};

/**
 * Logs a server error with a new id, and returns the id. The id goes in the error's `digest`, which
 * `useRouteError()` returns, so a log line can be found from a report of the page.
 */
function logServerError(error: unknown): string {
	const id = SERVER_ERROR_DIGEST + crypto.randomUUID().slice(0, 8);
	// oxlint-disable-next-line no-console -- the server has no other error sink yet.
	console.error(`[ebi] ${id}`, error);
	return id;
}

/**
 * Gives a thrown `Response`, such as `notFound()`, a digest that the browser can decode, and logs
 * each other error. Why log here: an `onError` replaces React's own log, and in production the SSR
 * render sees only a generic copy of the error.
 */
const flightOptions = {
	onError(error: unknown): string {
		return errorDigest(error) ?? logServerError(error);
	},
};

function flightResponse(payload: NavPayload): Response {
	return new Response(renderToReadableStream(payload, flightOptions), { headers: flightHeaders });
}

/**
 * Adds the status and headers that loaders and actions set with `data()` to a response. A response
 * that sets a cookie must not be cached, so it gets `Cache-Control: private, no-store`.
 */
function withResponseInit(
	response: Response,
	init: { headers: Headers; status?: number },
): Response {
	const own = response.headers.getSetCookie();
	const isPrivate =
		own.length === 0 || response.headers.get("cache-control") === "private, no-store";
	if ([...init.headers.keys()].length === 0 && init.status == null && isPrivate) {
		return response;
	}
	// Why a redirect keeps its own headers: they are for its target, such as a cache policy for one
	// visitor. A rendered page takes the headers of its loaders over the defaults of the render.
	const keepsOwn = isRedirect(response);
	const headers = new Headers(response.headers);
	headers.delete("set-cookie");
	for (const [name, value] of init.headers) {
		// Why not the content type: the render sets it, and the client reads a Flight redirect by it.
		if (
			name !== "set-cookie" &&
			name !== "content-type" &&
			!(keepsOwn && response.headers.has(name))
		) {
			headers.set(name, value);
		}
	}
	// Why this order: the layouts' cookies first, so a leaf redirect that clears one wins.
	for (const cookie of [...init.headers.getSetCookie(), ...own]) {
		headers.append("set-cookie", cookie);
	}
	if (headers.getSetCookie().length > 0) {
		headers.set("cache-control", "private, no-store");
	}
	// Why only over a 200: an error, a redirect, or a 404 keeps its own status.
	const status = response.status === 200 && init.status != null ? init.status : response.status;
	return new Response(response.body, { status, statusText: response.statusText, headers });
}

/**
 * Whether the browser gives a `Set-Cookie` value the default path of the URL that it asked: its
 * last `Path` is missing, empty, or does not start with `/`. A `__Host-` cookie stays as it is, so
 * the browser refuses it on the payload as it does on the document.
 */
function takesDefaultPath(cookie: string): boolean {
	if (/^\s*__host-/iu.test(cookie)) {
		return false;
	}
	let path: string | undefined;
	for (const part of cookie.split(";").slice(1)) {
		const at = part.indexOf("=");
		if ((at === -1 ? part : part.slice(0, at)).trim().toLowerCase() === "path") {
			path = at === -1 ? "" : part.slice(at + 1).trim();
		}
	}
	return path?.startsWith("/") !== true;
}

/**
 * The default cookie path (RFC 6265 §5.1.4) of a page's document: its path up to the last `/`, or
 * `/`. `null` when a `Path` attribute cannot hold it: a `;` ends the attribute, and Chromium ignores
 * a `Path` over 1024 bytes. The path of a parsed URL has no space or control character.
 */
function documentCookiePath(pathname: string): string | null {
	const at = pathname.lastIndexOf("/");
	const path = at <= 0 ? "/" : pathname.slice(0, at);
	return path.includes(";") || path.length > 1024 ? null : path;
}

/**
 * Gives each cookie of a payload answer that takes the default path the path that the page's
 * document would give it. Why: the browser takes a cookie's default path from the URL that it asked,
 * and the payload URL is one segment below the page. So `/settings/theme/_ebi` would scope it to
 * `/settings/theme`, and the document `/settings/theme` scopes it to `/settings`. Why last: the
 * browser uses a cookie's last `Path`.
 */
function withPagePath(response: Response, url: URL): Response {
	const cookies = response.headers.getSetCookie();
	const path = documentCookiePath(url.pathname.slice(0, -PAYLOAD_SEGMENT.length - 1));
	if (path == null || !cookies.some((cookie) => takesDefaultPath(cookie))) {
		return response;
	}
	// Why a copy: the headers of `Response.redirect()` are immutable.
	const headers = new Headers(response.headers);
	headers.delete("set-cookie");
	for (const cookie of cookies) {
		headers.append("set-cookie", takesDefaultPath(cookie) ? `${cookie}; Path=${path}` : cookie);
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

/**
 * An action's or loader's own `Response`, with `private, no-store` when it sets no cache header.
 * Why: it answers one visitor, such as a redirect after login.
 */
function privateResponse(response: Response): Response {
	if (response.headers.has("cache-control")) {
		return response;
	}
	// Why a copy: the headers of `Response.redirect()` are immutable.
	const copy = new Response(response.body, response);
	copy.headers.set("cache-control", "private, no-store");
	return copy;
}

/**
 * The Flight answer for a redirect that a loader or action returned or threw, or `null` for any
 * other value. Why the cookies: a redirect after a login or a logout sets the session, and the
 * client router follows only the location.
 */
function redirectPayload(value: unknown): Response | null {
	const location = value instanceof Response ? value.headers.get("location") : null;
	// Why the status check: a 201 has a `Location` too, and it is not a redirect.
	if (!isRedirect(value) || location == null) {
		return null;
	}
	// A `redirectDocument` response asks the client for a document load.
	const reload = value.headers.has(RELOAD_DOCUMENT_HEADER);
	const response = flightResponse({ segments: [], redirect: location, ...(reload && { reload }) });
	for (const cookie of value.headers.getSetCookie()) {
		response.headers.append("set-cookie", cookie);
	}
	return response;
}

/** Segment payloads for a client navigation or a prefetch: only the keys the client lacks. */
async function navigationPayload(request: Request, url: URL): Promise<Response> {
	// The page's URL: the request's, with no `/_ebi` at the end and no key params. Why the raw
	// search: a loader reads the same `url.search` as on a document load.
	const target = new URL(url);
	target.pathname = url.pathname.slice(0, -PAYLOAD_SEGMENT.length - 1) || "/";
	target.search = url.search
		.slice(1)
		.split("&")
		.filter((part) => part !== "" && part.split("=", 1)[0] !== PAYLOAD_KEY)
		.join("&");
	const matches = findMatches(target.pathname + target.search);
	if (matches == null) {
		return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
	}
	// A resource renders no segment. The client loads it as a document; a redirect to itself says so.
	if (matches.at(-1)?.route.kind === "resource") {
		return flightResponse({ segments: [], redirect: target.pathname + target.search });
	}
	// Why a document load before the loaders: a cookie they set with no `Path` must get the page's
	// path, and no `Path` attribute can hold this one.
	if (documentCookiePath(target.pathname) == null) {
		return flightResponse({
			segments: [],
			redirect: target.pathname + target.search,
			reload: true,
		});
	}
	// Why one param for each key: a key holds its path, and a path can hold a comma.
	const keys = new Set(url.searchParams.getAll(PAYLOAD_KEY));
	const wanted = matches.filter(
		(match) => match.route.client == null && (keys.size === 0 || keys.has(match.key)),
	);
	try {
		const segments = await renderInOrder(wanted, async (match) =>
			renderSegment({
				match,
				url: target,
				request: new Request(target, { headers: request.headers }),
			}),
		);
		return flightResponse({ segments });
	} catch (error) {
		const redirect = redirectPayload(error);
		if (redirect != null) {
			return redirect;
		}
		throw error;
	}
}

/** A content type that `Request.formData()` parses. */
const FORM_BODY = /^\s*(?:application\/x-www-form-urlencoded|multipart\/form-data)\s*(?:;|$)/iu;

/**
 * Runs the leaf route's action. Returns its data, the `Response` it returned, or the redirect it
 * threw. Each other thrown value goes to the caller, which renders it as the leaf's error.
 */
async function runAction(request: Request, url: URL, leaf: Match): Promise<unknown> {
	const module =
		typeof leaf.route.server === "function" ? await serverModule(leaf.route.server) : undefined;
	if (module?.action == null) {
		throw new EbiError({ code: "EBI_ACTION_MISSING", detail: `route \`${leaf.route.id}\`` });
	}
	// Why a clone: the action may read the body itself, as React Router's actions do. Why only a form
	// body: a JSON or binary body is not form data, and the action reads it from `request`.
	const formData = FORM_BODY.test(request.headers.get("content-type") ?? "")
		? await request.clone().formData()
		: new FormData();
	try {
		const result = await module.action({ params: leaf.params, request, formData, url });
		if (isData(result)) {
			addResponseInit(result.init, `route \`${leaf.route.id}\``);
			return result.data;
		}
		return result;
	} catch (error) {
		if (isRedirect(error)) {
			return error;
		}
		throw error;
	}
}

/**
 * Keeps the `Set-Cookie` and `Retry-After` headers of an action's thrown error `Response` for the
 * error page that replaces it, and cancels its body, which no one reads. Why no other header: each
 * other one, such as `Location`, `Cache-Control`, or `Content-Disposition`, is for the body that
 * the page replaces.
 */
function keepErrorHeaders(response: Response, route: RouteDef): void {
	const headers = new Headers();
	for (const cookie of response.headers.getSetCookie()) {
		headers.append("set-cookie", cookie);
	}
	const retryAfter = response.headers.get("retry-after");
	if (retryAfter != null) {
		headers.set("retry-after", retryAfter);
	}
	addResponseInit({ headers }, `route \`${route.id}\``);
	// Why the catch: the action can have read the body, and a read body refuses to cancel.
	response.body?.cancel().catch(() => undefined);
}

/**
 * What a page answers for a value that its action threw: a response that ends the request, or the
 * error of the leaf segment. As with a loader, the nearest `ErrorBoundary` renders the error with its
 * status, such as a 500.
 */
function actionFailure(error: unknown): Response | { thrown: unknown } {
	if (error instanceof EbiError && error.code === "EBI_ACTION_MISSING") {
		return new Response("Method Not Allowed", {
			status: 405,
			headers: { "cache-control": "no-store" },
		});
	}
	// A `Response` that is not an error, such as a 204, has no page to render.
	if (error instanceof Response && error.status < 400) {
		return privateResponse(error);
	}
	return { thrown: error };
}

/** The 403 for an action `POST` from another origin, or `null` when the origin may run it. */
function foreignOrigin(request: Request, url: URL): Response | null {
	const origin = request.headers.get("origin");
	if (isAllowedOrigin({ origin, url, allowed: allowedActionOrigins })) {
		return null;
	}
	const error = new EbiError({ code: "EBI_ACTION_ORIGIN", detail: `origin ${origin ?? "none"}` });
	return new Response(error.message, {
		status: 403,
		headers: { "content-type": "text/plain;charset=utf-8", "cache-control": "no-store" },
	});
}

/** The methods that a resource route's `loader` answers. Every other method goes to its `action`. */
const LOADER_METHODS = new Set(["GET", "HEAD"]);

/**
 * Answers a request to a resource route with its module's `Response`, as is. A thrown `Response` goes
 * out too. HEAD gets the loader's status and headers with no body.
 */
async function resourceResponse(request: Request, url: URL, match: Match): Promise<Response> {
	if (typeof match.route.server !== "function") {
		throw new EbiError({ code: "EBI_ROUTE_NO_MODULE", detail: `route \`${match.route.id}\`` });
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `resource()` types its module; the table widens it.
	const module = (await serverModule(match.route.server)) as unknown as ResourceModule;
	const isLoader = LOADER_METHODS.has(request.method);
	const run = isLoader ? module.loader : module.action;
	if (run == null) {
		const allow = [
			...(module.loader == null ? [] : LOADER_METHODS),
			...(module.action == null ? [] : ["POST"]),
		];
		return new Response("Method Not Allowed", {
			status: 405,
			headers: { allow: allow.join(", ") },
		});
	}
	// Why only with an `Origin`: a browser sends one on each cross-site POST, so a form on another
	// site is refused. A server, such as a webhook sender, sends none, and the route checks its auth.
	if (!isLoader && request.headers.has("origin")) {
		const refused = foreignOrigin(request, url);
		if (refused != null) {
			return refused;
		}
	}
	let response: unknown;
	try {
		response = await run({ params: match.params, request, url });
	} catch (error) {
		if (error instanceof Response) {
			return error;
		}
		throw error;
	}
	if (!(response instanceof Response)) {
		throw new EbiError({
			code: "EBI_RESOURCE_NOT_RESPONSE",
			detail: `route \`${match.route.id}\``,
		});
	}
	return request.method === "HEAD"
		? new Response(null, {
				status: response.status,
				statusText: response.statusText,
				headers: response.headers,
			})
		: response;
}

async function handle(request: Request, url: URL, nonce: string | undefined): Promise<Response> {
	if (url.pathname.endsWith(`/${PAYLOAD_SEGMENT}`)) {
		return navigationPayload(request, url);
	}
	const matches = findMatches(url.pathname + url.search);
	const leaf = matches?.at(-1);
	if (matches == null || leaf == null) {
		return notFoundDocument({ url, request });
	}
	if (leaf.route.kind === "resource") {
		return resourceResponse(request, url, leaf);
	}
	// Why an error and not a strip: the client router could not tell the page's param from its own.
	// Why only a page: a resource and a 404 have no payload.
	if (url.searchParams.has(PAYLOAD_KEY)) {
		const error = new EbiError({ code: "EBI_SEARCH_RESERVED" });
		return new Response(error.message, {
			status: 400,
			headers: { "content-type": "text/plain;charset=utf-8", "cache-control": "no-store" },
		});
	}
	return pageResponse({ request, url, nonce, matches, leaf });
}

/** A page's document, or its action's answer. */
async function pageResponse({
	request,
	url,
	nonce,
	matches,
	leaf,
}: {
	request: Request;
	url: URL;
	nonce: string | undefined;
	matches: readonly Match[];
	leaf: Match;
}): Promise<Response> {
	let actionData: unknown;
	let actionError: { thrown: unknown } | undefined;
	if (request.method === "POST") {
		// Why before the action: a form on another site can POST here with the visitor's cookies (CSRF).
		const refused = foreignOrigin(request, url);
		if (refused != null) {
			return refused;
		}
		try {
			actionData = await runAction(request, url, leaf);
		} catch (error) {
			const failure = actionFailure(error);
			if (failure instanceof Response) {
				return failure;
			}
			actionError = failure;
		}
		// A submit from the client router: answer with the leaf segment, or the redirect.
		if (request.headers.get("x-ebi") === "action") {
			const redirect = redirectPayload(actionData);
			if (redirect != null) {
				return redirect;
			}
			if (actionError != null) {
				return flightResponse({
					segments: [await renderSegment({ match: leaf, url, request, actionError })],
				});
			}
			// A `Response` is not Flight data; the client handles its status as it does middleware's.
			if (actionData instanceof Response) {
				return privateResponse(actionData);
			}
			const segment = await renderSegment({ match: leaf, url, request, actionData });
			return flightResponse({ segments: [segment], actionData });
		}
		if (actionData instanceof Response) {
			return privateResponse(actionData);
		}
	}

	// PPR: the prerendered shell goes out at once; the request renders only the holes.
	// Why `Object.hasOwn`: a route id can be the name of an `Object.prototype` member, such as
	// `constructor`, and a read of that name from the manifest gives the member, not a shell.
	const shell =
		request.method === "GET" &&
		!url.searchParams.has("__noppr") &&
		Object.hasOwn(pprManifest, leaf.route.id)
			? pprManifest[leaf.route.id]
			: undefined;
	try {
		const payload = await documentPayload({
			url,
			request,
			matches,
			leaf,
			actionData,
			actionError,
			resuming: shell != null,
		});
		const failed = payload.segments.find((segment) => segment.error != null)?.error;
		if (failed != null) {
			return await renderDocument({ ...payload, shell: false });
		}
		if (shell != null) {
			return await shellDocument({ shell, payload, nonce });
		}
		return await renderDocument(payload);
	} catch (error) {
		if (error instanceof Response) {
			return privateResponse(error);
		}
		throw error;
	}
}

/** The document of a page with a PPR shell: the shell with its resumed holes, or a new render. */
async function shellDocument({
	shell,
	payload,
	nonce,
}: {
	shell: NonNullable<PprManifest[string]>;
	payload: Payload;
	nonce: string | undefined;
}): Promise<Response> {
	const use = shellUse(shell, payload);
	if (use === "stale") {
		return renderDocument({ ...payload, shell: false });
	}
	const page = payload.segments.at(-1);
	const built = use === "built" && page != null ? shell.flight : undefined;
	// Why only the page's segment: the browser and the ssr side take the layouts from the build.
	const flight = renderToReadableStream(
		built == null || page == null ? payload : { ...payload, segments: [page] },
		flightOptions,
	);
	const html = await ssr();
	// Why a parse for each request: React writes to the state while it resumes.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the build wrote this JSON from React's own `PostponedState`.
	const postponed = JSON.parse(shell.postponed) as PostponedState;
	const body = html.resumeHtml({ shell, postponed, nonce, flight, built });
	return new Response(body, { headers: { ...htmlHeaders, "x-ebi": "ppr" } });
}

/**
 * Whether a document waits for its whole page before the first byte. Why a form POST and a bot: a
 * streamed Suspense boundary lands in a hidden segment that only JS reveals. A document POST comes
 * from a form with no JS (an enhanced form sends `x-ebi: action`), and a crawler must read each
 * boundary. Each other document streams: the shell goes out at once, and each boundary follows when
 * it settles.
 */
function waitsForAll(request: Request | undefined): boolean {
	return request != null && (request.method === "POST" || isbot(request.headers.get("user-agent")));
}

/**
 * Renders a document whose status comes from its first route error. An error in the shell gets its
 * status too. A streamed boundary that throws after the first byte keeps the status, and the browser
 * renders the route's error boundary in its place, as for a PPR hole.
 */
async function renderDocument(payload: Payload): Promise<Response> {
	const html = await ssr();
	const store = scope.getStore();
	const failed = payload.segments.find((segment) => segment.error != null)?.error;
	let thrown: unknown;
	let thrownAt: number | undefined;
	try {
		const stream = await html.renderHtml(renderToReadableStream(payload, flightOptions), {
			allReady: waitsForAll(store?.request),
			nonce: store?.nonce,
			onRenderError: (error, depth) => {
				if (thrown == null) {
					thrown = error;
					thrownAt = depth;
				}
			},
		});
		if (thrown == null) {
			return new Response(stream, {
				status: failed == null ? 200 : statusOf(failed),
				headers: htmlHeaders,
			});
		}
		await stream.cancel();
	} catch (error) {
		thrown = error;
	}
	if (failed != null) {
		// The error page itself failed: nothing is left to render it.
		throw thrown;
	}
	// A component threw while it rendered. The server renderer has no error boundaries, so the page
	// renders again with the error on the segment that threw, and its nearest boundary in its place.
	const error = routeErrorOf(thrown, { dev: import.meta.env.DEV });
	const depth = thrownAt ?? payload.segments.length - 1;
	const segment = payload.segments[depth];
	if (segment == null) {
		throw thrown;
	}
	return renderDocument({
		...payload,
		segments: payload.segments.with(depth, { ...segment, element: null, error }),
		queries: null,
	});
}

/** The id of the segment that stands in for a page when no route matches the URL. */
const NOT_FOUND_ID = "ebi:not-found";

/** The document for a URL that matches no route: the outer layout, with a 404 in place of its page. */
async function notFoundPayload({ url, request }: { url: URL; request: Request }): Promise<Payload> {
	const outer = routes.find((candidate) => candidate.children != null && candidate.path == null);
	const layoutSegment =
		outer == null
			? []
			: [await renderSegment({ match: { route: outer, params: {}, key: outer.id }, url, request })];
	const error: RouteErrorValue = { kind: "response", status: 404, statusText: "Not Found" };
	return {
		segments: [...layoutSegment, { id: NOT_FOUND_ID, key: NOT_FOUND_ID, element: null, error }],
		leaf: { id: NOT_FOUND_ID, params: {} },
		url: url.pathname + url.search,
		segmentDirectory,
	};
}

/** The 404 document, or the redirect of the outer layout's loader, such as to a sign-in page. */
async function notFoundDocument({
	url,
	request,
}: {
	url: URL;
	request: Request;
}): Promise<Response> {
	try {
		return await renderDocument(await notFoundPayload({ url, request }));
	} catch (error) {
		if (error instanceof Response) {
			return privateResponse(error);
		}
		throw error;
	}
}

/** `context.nonce` is the CSP nonce of the document, from the host, such as app-server's request context. */
async function handler(
	request: Request,
	context: { nonce?: string | undefined } = {},
): Promise<Response> {
	const url = new URL(request.url);
	const { nonce } = context;
	// Why: the nonce goes into HTML attributes as it is.
	if (nonce != null && !/^[\w+/-]+={0,2}$/u.test(nonce)) {
		throw new EbiError({ code: "EBI_CSP_NONCE" });
	}
	try {
		if (tableError != null) {
			throw tableError;
		}
		const collected = { headers: new Headers() };
		const response = await scope.run({ request, nonce, response: collected }, async () => {
			try {
				return await handle(request, url, nonce);
			} catch (error) {
				// Why here: a loader can throw a `Response` on each path, a document, a navigation, or the
				// segment after an action, and each one answers one visitor.
				if (!(error instanceof Response)) {
					throw error;
				}
				const redirect = request.headers.get("x-ebi") === "action" ? redirectPayload(error) : null;
				return redirect ?? privateResponse(error);
			}
		});
		const answer = withResponseInit(response, collected);
		return url.pathname.endsWith(`/${PAYLOAD_SEGMENT}`) ? withPagePath(answer, url) : answer;
	} catch (error) {
		if (!import.meta.env.DEV) {
			throw error;
		}
		// oxlint-disable-next-line no-console -- in development, the terminal shows the error with its stack.
		console.error(error);
		return devErrorDocument(error, nonce);
	}
}

/**
 * The pages with a static HTML file in the client build: each prerendered page with no params and
 * no dynamic hole. A page with a hole has a PPR shell, which the handler serves.
 */
export function prerenderedPaths(): string[] {
	return staticPaths(routes).filter((path) => {
		const leaf = findMatches(path)?.at(-1);
		// A prerendered resource is a file at its own path, which the host serves as an asset.
		return (
			leaf != null && leaf.route.kind !== "resource" && !Object.hasOwn(pprManifest, leaf.route.id)
		);
	});
}

/** The server entry that plugin-rsc and app-server call. */
const server = { fetch: handler };
export default server;

// ---------- build ----------

/** How long a prerender keeps running after its last `dynamic()` before it cuts off the holes. */
const FLIGHT_CUTOFF_MS = 250;

/** Runs a Flight prerender. A render that reaches `dynamic()` is cut off once the rest settles: a partial prelude. */
async function prerenderPayload({
	render,
	request,
	nonce,
}: {
	render: () => Promise<unknown>;
	request: Request;
	nonce: string;
}): Promise<{ bytes: Uint8Array<ArrayBuffer>; partial: boolean; nonceRead: boolean }> {
	const controller = new AbortController();
	let quiet: ReturnType<typeof setTimeout> | undefined;
	const prerender = {
		dynamicReached: false,
		nonceRead: false,
		nonce,
		failure: undefined as EbiError | undefined,
		onDynamic: () => {
			clearTimeout(quiet);
			quiet = setTimeout(() => {
				controller.abort(new Error("ebi: prerender cutoff"));
			}, FLIGHT_CUTOFF_MS);
		},
	};
	// Why: an `EbiError` in a prerender, such as `EBI_REQUEST_AT_BUILD`, fails the build.
	let failure: EbiError | undefined;
	let result: Awaited<ReturnType<typeof prerenderFlight>>;
	try {
		result = await scope.run({ request, prerender }, async () =>
			prerenderFlight(await render(), {
				signal: controller.signal,
				onError: (error: unknown) => {
					if (error instanceof EbiError) {
						failure ??= error;
					} else if (!controller.signal.aborted) {
						// oxlint-disable-next-line no-console -- a build-time render error; Vite shows the console output.
						console.error(error);
					}
				},
			}),
		);
	} catch (error) {
		// Why the recorded error first: the app can catch the error of `request()` or of a param read,
		// and then fail in another way, such as a redirect.
		if (prerender.failure != null) {
			throw prerender.failure;
		}
		throw error;
	} finally {
		clearTimeout(quiet);
	}
	// Why `prerender.failure` first: the app can catch that error and then render with no error.
	failure = prerender.failure ?? failure;
	if (failure != null) {
		throw failure;
	}
	const bytes = new Uint8Array(await new Response(result.prelude).arrayBuffer());
	return { bytes, partial: prerender.dynamicReached, nonceRead: prerender.nonceRead };
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * What the PPR manifest keeps of the render that made a shell: the inputs of its layouts, and its
 * Flight text when a request can take its layouts from it. The text is absent when a layout reached
 * `dynamic()`, read `nonce()`, or got loader data, or when the Flight holds bytes that are not text.
 *
 * Why `partial` shows a hole of a layout: the page is a client route, which renders nothing here,
 * and the queries are not in this render. Why a render with no hole is whole: React ends it only
 * when each part has settled.
 */
function builtShell({
	flight,
	leaf,
	payload,
}: {
	flight: { bytes: Uint8Array; partial: boolean; nonceRead: boolean };
	leaf: Match;
	payload: Payload | undefined;
}): { layouts?: LayoutInputs | undefined; flight?: string | undefined } {
	const layouts = payload == null ? undefined : layoutInputs(payload);
	// Why only a client page: the request then renders one segment, `ClientRoute`, and each other
	// segment of the document is the build's.
	const reusable =
		leaf.route.client != null &&
		layouts != null &&
		!layouts.data.includes("d") &&
		!flight.partial &&
		!flight.nonceRead;
	if (!reusable) {
		return { layouts };
	}
	try {
		return { layouts, flight: utf8.decode(flight.bytes) };
	} catch {
		return { layouts };
	}
}

/** One file the build writes into the client output, with a line for the build log. */
export type BuildFile = { path: string; data: Uint8Array | string; log: string };

/** The GET body of a prerendered resource, at its own path. A status other than 200 fails the build. */
async function resourceFile({
	path,
	url,
	request,
	leaf,
}: {
	path: string;
	url: URL;
	request: Request;
	leaf: Match;
}): Promise<BuildFile> {
	const response = await scope.run(
		// Why no nonce: a resource file is not a document, so it has no inline script to trust.
		{ request, prerender: { dynamicReached: false, nonce: "", onDynamic: () => {} } },
		async () => resourceResponse(request, url, leaf),
	);
	if (response.status !== 200) {
		throw new EbiError({
			code: "EBI_PRERENDER_ROUTE_ERROR",
			detail: `resource \`${leaf.route.id}\` answered ${response.status} at build time`,
		});
	}
	const data = new Uint8Array(await response.arrayBuffer());
	return { path, data, log: `resource ${path} ${data.length} B` };
}

/**
 * The path of the build's URL for a route with params: the marker in place of each param and of a
 * splat. Why `(?<=^|\/)`: only a `:` at the start of a part is a param, as in the matcher.
 */
function samplePath(path: string, marker: string): string {
	return path.replaceAll(/(?<=^|\/):[^/]*/gu, marker).replace(/(?<=^|\/)\*\/*$/u, marker);
}

/**
 * Whether the build's URL for a route with params reaches that route. Why not always: the build
 * has one URL for the route, and an earlier route can answer it, such as `/docs/:name` before
 * `/docs/*`.
 */
function reachesRoute({ path, sampleOf }: { path: string; sampleOf: RouteDef }): boolean {
	const first = findMatches(path)?.at(-1)?.route.id;
	if (first == null || first === sampleOf.id) {
		return true;
	}
	// oxlint-disable-next-line no-console -- a build-time notice; Vite shows the console output.
	console.warn(
		`[ebi] ${sampleOf.path}: the route \`${first}\` answers the build's URL for this route, so each request renders the page (no PPR).`,
	);
	return false;
}

/** The build's URL path for each prerendered page with params, with the route that it stands for. */
function samplePages(marker: string): { path: string; sampleOf: RouteDef }[] {
	return (
		[...walkRoutes(routes)]
			.filter(
				(route) =>
					route.prerender === true &&
					route.kind !== "resource" &&
					route.path != null &&
					hasParams(route.path),
			)
			// Why the splat too: it is a param, and the build has no value for it.
			.map((route) => ({ path: samplePath(route.path ?? "", marker), sampleOf: route }))
			.filter((page) => reachesRoute(page))
	);
}

/**
 * Whether a page of the build has the params of one URL: a concrete path that a route with params
 * answers, such as `/a/b` after `/a/:x`. Its params are real, so its loader reads them.
 */
function isOneUrl(leaf: Match, sampleOf: RouteDef | undefined): boolean {
	return sampleOf == null && Object.keys(leaf.params).length > 0;
}

/**
 * Random digits that stand in for a value that the build does not have. Why 15 digits with no zero
 * first: a route that reads the value as a number then writes the same digits.
 */
function buildToken(): string {
	const [random = 0n] = crypto.getRandomValues(new BigUint64Array(1));
	return String(100_000_000_000_000n + (random % 900_000_000_000_000n));
}

/**
 * Called by the Vite plugin after the build. Writes:
 * - a static HTML file for each fully static page (CDN),
 * - one `.rsc` file per server segment, prefixed `F` (full) or `P` (partial, holes still open),
 * - the PPR manifest: the HTML prelude and postponed state of each page with holes.
 */
/** `prefetch` is whether a route declares one, so the plugin can check that Query is on. */
export async function build(): Promise<{
	files: BuildFile[];
	ppr: PprManifest;
	prefetch: boolean;
}> {
	const files: BuildFile[] = [];
	const ppr: PprManifest = {};
	const segmentsDone = new Set<string>();
	// Why random: static output that holds one of these values took it from a build-time URL, and no
	// page content holds it by chance. Why only digits: a change of case or of separators keeps them.
	/** The marker that stands in for each param of a prerendered route with params. */
	const marker = buildToken();
	const originToken = buildToken();
	/** The origin of each build-time URL. The build has no visitor, so it has no real origin. */
	const origin = `http://${originToken}.ebi.local`;
	/** Stops the build when static output of a route holds the marker or the origin. */
	const checkStatic = (data: Uint8Array | string, route: RouteDef): void => {
		// Why `Buffer`: it finds text in bytes with no copy of a large file as a string.
		const text =
			typeof data === "string" ? data : Buffer.from(data.buffer, data.byteOffset, data.length);
		const detail = `route \`${route.id}\``;
		if (text.includes(marker)) {
			throw new EbiError({ code: "EBI_PRERENDER_PARAMS_LOADER", detail });
		}
		if (text.includes(originToken)) {
			throw new EbiError({ code: "EBI_PRERENDER_ORIGIN", detail });
		}
	};
	// Why each server module: a route that is not prerendered must fail the build too, not its first request.
	for (const route of walkRoutes(routes)) {
		if (typeof route.server === "function") {
			checkServerModule(route, await route.server());
		}
	}
	const html = await ssr();
	// Pages with no params, then one PPR shell per prerendered route with params, keyed by route id.
	// `sampleOf` is the route that a path with the marker stands for.
	const pages: { path: string; sampleOf?: RouteDef }[] = [
		...staticPaths(routes)
			.filter((path) => findMatches(path)?.at(-1)?.route.kind !== "resource")
			.map((path) => ({ path })),
		...samplePages(marker),
	];
	for (const path of staticPaths(routes)) {
		const leaf = findMatches(path)?.at(-1);
		if (leaf?.route.kind === "resource") {
			const url = new URL(path, origin);
			const file = await resourceFile({ path, url, request: new Request(url), leaf });
			checkStatic(file.data, leaf.route);
			files.push(file);
		}
	}
	for (const { path, sampleOf } of pages) {
		const matches = findMatches(path);
		const leaf = matches?.at(-1);
		if (matches == null || leaf == null) {
			throw new EbiError({ code: "EBI_NOT_FOUND", detail: path });
		}
		const url = new URL(path, origin);
		const request = new Request(url);
		const isParam = sampleOf != null;
		const oneUrl = isOneUrl(leaf, sampleOf);
		// Why random: raw HTML of the page, such as CMS content, must not hold the placeholder and so get
		// each request's nonce. The build makes it after the content exists.
		const placeholder = crypto.randomUUID();
		let payload: Payload | undefined;
		const flight = await prerenderPayload({
			render: async () => {
				payload = await documentPayload({
					url,
					request,
					matches,
					leaf,
					prerendering: true,
					sample: isParam,
				});
				return payload;
			},
			request,
			nonce: placeholder,
		});
		const page = await html.prerenderHtml({
			flight: flight.bytes,
			partial: flight.partial,
			queries: leaf.route.prefetch != null,
			placeholder,
		});
		if (page == null) {
			ppr[leaf.route.id] = null;
			// oxlint-disable-next-line no-console -- a build-time notice; Vite shows the console output.
			console.warn(
				`[ebi] ${path}: React wrote a reveal script into the shell, so each request renders the page (no PPR).`,
			);
		} else if (oneUrl && page.postponed != null) {
			// Why no shell: the manifest has one shell for each route, and this one holds the params of one
			// URL. Each request renders the page, unless the route gets a shell of its own below.
			ppr[leaf.route.id] = null;
		} else if (page.postponed != null) {
			checkStatic(page.prelude, leaf.route);
			ppr[leaf.route.id] = {
				prelude: page.prelude,
				postponed: JSON.stringify(page.postponed),
				placeholder,
				...builtShell({ flight, leaf, payload }),
			};
		} else if (!isParam) {
			// Why the Flight data too: the page holds it for hydration, and a chunk with bytes that are not
			// UTF-8 is base64 there.
			checkStatic(flight.bytes, leaf.route);
			checkStatic(page.prelude, leaf.route);
			files.push({
				path: path === "/" ? "/index.html" : `${path}/index.html`,
				data: page.prelude,
				log: `static html ${path}`,
			});
		}
		// Segment files for client navigation from a CDN. Client routes need none.
		const segments = matches.filter(
			(match) =>
				match.route.client == null && !segmentsDone.has(match.key) && !(isParam && match === leaf),
		);
		for (const match of segments) {
			segmentsDone.add(match.key);
			const out = await prerenderPayload({
				render: async () => renderSegment({ match, url, request }),
				request,
				nonce: placeholder,
			});
			checkStatic(out.bytes, match.route);
			const data = new Uint8Array(out.bytes.length + 1);
			data[0] = out.partial ? SEGMENT_PARTIAL : SEGMENT_FULL;
			data.set(out.bytes, 1);
			files.push({
				path: segmentFile(match.key, { directory: segmentDirectory }),
				data,
				log: `segment ${match.key}${out.partial ? " (partial)" : ""} ${data.length} B`,
			});
		}
	}
	return { files, ppr, prefetch: [...walkRoutes(routes)].some((route) => route.prefetch != null) };
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
