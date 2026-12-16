// The rsc environment entry: documents, segment payloads, actions, and the build-time prerender.
import { AsyncLocalStorage } from "node:async_hooks";

import { prerender as prerenderFlight } from "@vitejs/plugin-rsc/rsc/static";
import { renderToReadableStream } from "@vitejs/plugin-rsc/rsc/server";
import { isbot } from "isbot";
import type { ComponentType, ReactElement, ReactNode } from "react";
import type { PostponedState } from "react-dom/static";
// Why a static import: the build writes the manifest before the server starts, so the server reads it
// once, when it loads. In development, the module is empty.
import pprManifest from "virtual:ebi/ppr-manifest";
import routes, { allowedActionOrigins, handleError, segmentDirectory } from "virtual:ebi/routes";

import { RouteData } from "../client/router.js";
import { EbiError, errors, setErrorCatalog } from "../core/errors.js";
import { headKeys, isDocumentTag, segmentHead } from "../core/head.js";
import {
	decodeErrorDigest,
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
	routeExports,
	segmentFile,
	staticPaths,
	walkRoutes,
} from "../core/routes.js";
import type {
	BuiltPage,
	DataPage,
	HeadersArgs,
	HoleData,
	Match,
	MetaDescriptor,
	NavPayload,
	Params,
	Payload,
	QueryEntry,
	ResourceModule,
	RouteDef,
	RouteQueries,
	Segment,
	ServerRouteModule,
} from "../core/routes.js";
import { routeSearch } from "../core/href.js";
import { rootPrefetchWarnings, validateRoutes } from "../core/manifest.js";
import { isAllowedOrigin } from "../core/origin.js";
import { routeQueries } from "../query/stream.js";
import type { RunningQueries } from "../query/stream.js";
import { devErrorDocument } from "./dev-error.js";
import type {
	prerenderHtml,
	renderData,
	renderHtml,
	resumeBuilt,
	resumeHtml,
	stitch,
	tagsHtml,
} from "./entry.ssr.js";
import { cloneJson, isJson } from "./json.js";
import { READS_NOINDEX } from "./sitemap.js";
import { addResponseInit, isPrerendering, loaderParams, scope } from "./request.js";
import type { Scope } from "./request.js";
import { payloadResponse } from "./transport.js";
import { isData } from "../core/data.js";

setErrorCatalog(errors);

type Ssr = {
	renderHtml: typeof renderHtml;
	renderData: typeof renderData;
	prerenderHtml: typeof prerenderHtml;
	resumeHtml: typeof resumeHtml;
	resumeBuilt: typeof resumeBuilt;
	stitch: typeof stitch;
	tagsHtml: typeof tagsHtml;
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
 * The route that the build's prerender works on now: the route whose module, loader, or segment it
 * runs, or else the page's leaf route.
 */
const prerenderRoute = new AsyncLocalStorage<string>();

/**
 * The server exports of a route, such as `loader`, `action`, and `headers`, or `undefined` for a
 * route with none, such as a client route. Why one function: a `module` route (#121) keeps these
 * exports in the server half of its module, and only this function must find that half.
 */
async function routeServerExports(route: RouteDef): Promise<ServerRouteModule | undefined> {
	return typeof route.server === "function" ? serverModule(route.server) : undefined;
}

/** What a route's `headers` gives, from either form of the export. */
function headersOf(module: ServerRouteModule, args: HeadersArgs): Headers | undefined {
	const { headers } = module;
	if (headers == null) {
		return undefined;
	}
	// Why the object form: React Router takes a record of headers as well as a function.
	return new Headers(typeof headers === "function" ? headers(args) : headers);
}

/** The `Set-Cookie` lines of `from` that `to` lacks, in order. Why the whole line: a cookie can come twice. */
function newCookies(from: Headers, to: Headers): string[] {
	const have = new Set(to.getSetCookie());
	return from.getSetCookie().filter((cookie) => !have.has(cookie));
}

/** A route's headers, after the `Set-Cookie` lines of its parent's that it lacks. */
function withParentCookies(own: Headers, parent: Headers): Headers {
	const merged = new Headers();
	for (const cookie of newCookies(parent, own)) {
		merged.append("set-cookie", cookie);
	}
	for (const [name, value] of own) {
		if (name !== "set-cookie") {
			merged.set(name, value);
		}
	}
	for (const cookie of own.getSetCookie()) {
		merged.append("set-cookie", cookie);
	}
	return merged;
}

/**
 * The headers of a page from its routes' `headers`, as in React Router: each route gets its
 * parent's result, and the deepest route that exports `headers` wins. Each `Set-Cookie` of a parent
 * stays, as React Router prepends it to the child's result.
 */
async function routeHeaders(
	matches: readonly Match[],
	recorded: {
		loader: Map<string, Headers>;
		action: Headers;
		error: Map<string, Headers>;
		failed: Set<string>;
	},
	atBuild = false,
): Promise<Headers> {
	const failing = matches.findIndex((match) => recorded.failed.has(match.route.id));
	const boundary = failing === -1 ? -1 : await boundaryIndex(matches, failing);
	// Why to the boundary: the routes below it do not render, so their `headers` do not apply.
	const walked = boundary === -1 ? matches : matches.slice(0, boundary + 1);
	// Why the first route from the boundary down with error headers: as in React Router, a route
	// above may fail with a plain error while the route below it threw a `Response`.
	const errorHeaders = matches
		.slice(Math.max(boundary, 0))
		.map((match) => recorded.error.get(match.route.id))
		.find((headers) => headers != null);
	let parentHeaders = new Headers();
	for (const [index, match] of walked.entries()) {
		const module = await routeServerExports(match.route);
		const own =
			module == null
				? undefined
				: headersOf(module, {
						loaderHeaders: new Headers(recorded.loader.get(match.route.id)),
						parentHeaders: new Headers(parentHeaders),
						actionHeaders: match === matches.at(-1) ? new Headers(recorded.action) : new Headers(),
						errorHeaders: new Headers(index === boundary ? errorHeaders : undefined),
					});
		// Why: the headers of a static page go to each visitor, as the CDN serves the file.
		if (atBuild && own != null && own.getSetCookie().length > 0) {
			throw new EbiError({
				code: "EBI_PRERENDER_SET_COOKIE",
				detail: `route \`${match.route.id}\``,
			});
		}
		if (own != null) {
			parentHeaders = withParentCookies(own, parentHeaders);
		}
	}
	return parentHeaders;
}

/**
 * The index of the route whose `ErrorBoundary` renders the error of `matches[failing]`: the nearest
 * one at or above it. Why the root with none: ebi's own error page then renders in its place.
 */
async function boundaryIndex(matches: readonly Match[], failing: number): Promise<number> {
	for (let index = failing; index > 0; index--) {
		const route = matches[index]?.route;
		// Why the client route's facts: the rsc build has no client module to load.
		if (
			route != null &&
			(routeExports(route, "client")?.includes("ErrorBoundary") === true ||
				(await routeServerExports(route))?.ErrorBoundary != null)
		) {
			return index;
		}
	}
	return 0;
}

/**
 * The routes' `headers` of a static page at build time, by app-server's manifest key, or `{}` when
 * it has none. Why the prerender scope: a hook can read `isPrerendering()` or `nonce()`.
 */
async function staticHeaders(
	path: string,
	matches: readonly Match[],
	request: Request,
): Promise<Record<string, Record<string, string>>> {
	const empty = {
		loader: new Map(),
		action: new Headers(),
		error: new Map(),
		failed: new Set<string>(),
	};
	const prerender = { dynamicReached: false, nonce: "", onDynamic: () => {} };
	const own = await scope.run({ request, prerender }, async () =>
		routeHeaders(matches, empty, true),
	);
	// Why not the content type: the host gives the file its own, by its name.
	own.delete("content-type");
	// Why without a trailing slash: app-server finds a page's headers by that key.
	const key = path.replace(/\/+$/u, "") || "/";
	return [...own.keys()].length === 0 ? {} : { [key]: Object.fromEntries(own) };
}

/**
 * A document that ebi rendered, with its routes' `headers` over its own. Why only such a document:
 * a redirect's headers are for its target, a navigation payload is not the page, and an action's
 * own `Response` is the action's. Why each cookie stays: a loader's `Set-Cookie` must go out even
 * when `headers` does not return it, and once only.
 */
async function withRouteHeaders(response: Response, store: Scope): Promise<Response> {
	const recorded = store.routeHeaders;
	if (recorded?.rendered !== true) {
		return response;
	}
	let own: Headers;
	try {
		own = await scope.run(store, async () => routeHeaders(recorded.matches, recorded));
	} catch (error) {
		// Why: the render has started, and no one reads its stream now.
		await response.body?.cancel().catch(() => undefined);
		throw error;
	}
	if ([...own.keys()].length === 0) {
		return response;
	}
	const headers = new Headers(response.headers);
	for (const [name, value] of own) {
		// Why not the content type: the render sets it.
		if (name !== "set-cookie" && name !== "content-type") {
			headers.set(name, value);
		}
	}
	for (const cookie of newCookies(own, response.headers)) {
		headers.append("set-cookie", cookie);
	}
	// Why after the route's headers: a document that sets a cookie is for one visitor.
	if (headers.getSetCookie().length > 0) {
		headers.set("cache-control", "private, no-store");
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

/**
 * `placeholder` stands in for the nonce in `prelude`: each request puts its own nonce there.
 * `prelude` holds no document tag, such as the title: each request writes its own (see `tags`).
 * `null` for a page with holes and no shell: each request renders it.
 */
export type PprManifest = Record<
	string,
	{
		prelude: string;
		/** React's state of the prerender. A request resumes a copy of it (see `cloneJson`). */
		postponed: PostponedState;
		placeholder: string;
		/**
		 * Where the document tags go in `prelude`, and the tags of the build: their `metaText` and
		 * their HTML. Absent when `prelude` has no head: the request's render then writes its tags.
		 */
		tags?: { at: number; text?: string | undefined; html: string } | undefined;
		/** The `metaText` of the tags and the JSON-LD that `prelude` holds in their places. */
		placed: string;
		/**
		 * A tag that `prelude` holds in its place has a key that another tag can replace, such as a
		 * link that is the canonical link and a stylesheet. `placed` is then the text of the tags that
		 * render, after each replacement.
		 */
		keyed?: true | undefined;
		/**
		 * The build's document, when a request can take its layouts from it: its Flight text, and the
		 * `layoutData` of its render. `prelude` then holds the script that gives the browser the text,
		 * and `at` is the place in `prelude` of the script with the request's page. See `builtPage`.
		 */
		built?:
			| {
					flight: string;
					data: string;
					at: number;
					/** The place of each `dynamic` segment: a request renders only those (see `holeDocument`). */
					holes?: number[];
					/** The key of each segment of the build, with `holes`: a request with other keys renders each segment. */
					keys?: string[];
			  }
			| undefined;
	} | null
>;

/**
 * The text of each JSON-LD script of a rendered segment. Why apart from the segment: Flight sends
 * each field of a segment, and a segment holds its JSON-LD only as an element. The map keeps an
 * entry only as long as its segment.
 */
const segmentJsonLd = new WeakMap<Segment, readonly string[]>();

/**
 * The value of a tag's attribute as its type and its text. `null` for no value: React leaves the
 * attribute out. `false` when the value is not a primitive. Why the type: `JSON.stringify` cannot
 * write a `bigint` or `NaN`.
 */
function valueText(value: unknown): readonly [string, string] | null | false {
	if (value == null) {
		return null;
	}
	if (
		typeof value === "string" ||
		typeof value === "number" ||
		typeof value === "boolean" ||
		typeof value === "bigint"
	) {
		return [typeof value, String(value)];
	}
	return false;
}

/** The robots rules that take a value after a colon. Any other word before a colon names a crawler. */
const ROBOTS_WITH_VALUE = new Set([
	"max-snippet",
	"max-image-preview",
	"max-video-preview",
	"unavailable_after",
]);

/**
 * Whether a `robots` value asks every search engine not to index: a whole rule `noindex` or `none`,
 * such as in `index, NoIndex`. Why whole rules: `max-image-preview:none` keeps the page in the index.
 * Why not a header for one crawler, such as `otherbot: noindex`: the sitemap is for each crawler,
 * as the tag of one crawler, such as `googlebot`, does not count either.
 */
function isNoindex(value: unknown): boolean {
	if (typeof value !== "string") {
		return false;
	}
	const crawler = /^\s*(?<name>[\w-]+)\s*:/u.exec(value)?.groups?.name?.toLowerCase();
	if (crawler != null && !ROBOTS_WITH_VALUE.has(crawler)) {
		return false;
	}
	return value.split(",").some((rule) => /^(?:noindex|none)$/iu.test(rule.trim()));
}

/**
 * The `X-Robots-Tag` that a PPR page's routes' `headers` give for its bare URL, as for a fully static
 * page, or `undefined` when it can be different for each request. Why run `headers` here: a PPR
 * page's headers come at request time, so the manifest has none. Why `undefined` when `headers`
 * reads the request or `isPrerendering()`, or throws: the build's answer is not the visitor's, and
 * this check must not fail a build that has no other error.
 */
async function pprRobotsHeader(
	matches: readonly Match[],
	request: Request,
): Promise<string | undefined> {
	const empty = {
		loader: new Map(),
		action: new Headers(),
		error: new Map(),
		failed: new Set<string>(),
	};
	const prerender: NonNullable<Scope["prerender"]> = {
		dynamicReached: false,
		nonce: "",
		onDynamic: () => {},
	};
	let own: Headers;
	try {
		own = await scope.run({ request, prerender }, async () => routeHeaders(matches, empty));
	} catch {
		// Why no error: the request runs `headers` with its own loader headers and request, and
		// reports an error there.
		return undefined;
	}
	return prerender.prerenderingRead === true ? undefined : (own.get("x-robots-tag") ?? undefined);
}

/**
 * Whether a prerendered page came out with `noindex`: a route error, whose page ebi marks
 * `noindex`, or the winning `robots` tag (the deepest segment's), or, for a PPR page, the
 * `X-Robots-Tag` of its `headers`. A fully static page's headers are checked where the build writes
 * them to the manifest.
 */
async function pageNoindex({
	payload,
	matches,
	request,
	partial,
}: {
	payload: Payload;
	matches: readonly Match[];
	request: Request;
	partial: boolean;
}): Promise<boolean> {
	if (payload.segments.some((segment) => segment.error != null)) {
		return true;
	}
	const lists = payload.segments.map((segment) => segment.head);
	const tagged = payload.segments.some((_, depth) =>
		segmentHead(lists, depth).some(
			(tag) =>
				typeof tag.name === "string" &&
				tag.name.toLowerCase() === "robots" &&
				isNoindex(tag.content),
		),
	);
	return tagged || (partial && isNoindex(await pprRobotsHeader(matches, request)));
}

/**
 * One kind of the tags of each segment of a document as text, which a request compares with the
 * build's. `document` is each tag of the whole document, such as the title: a request with other
 * tags than the build's writes its own into the shell. `placed` is each tag that stays in its
 * segment, such as a stylesheet link, with the JSON-LD: the HTML of the shell holds them, so a
 * request with others gets a new render.
 *
 * Why from `head` and the scripts' text, not from what `meta` returned: they are what the document
 * renders, and the app can change its own objects after it returns them. `undefined` when a tag has
 * a value that is not a primitive, such as an object: the app can change it before the render.
 *
 * With `rendered`, the text has only the tags that render: not a tag that a deeper segment's tag
 * replaces. Why not for each request: only a placed tag with a key can lose its place to a tag of
 * the other kind (see `placedKeyed`), and the scan of each deeper segment costs each request.
 */
function metaText(
	payload: Payload,
	kind: "document" | "placed",
	rendered = false,
): string | undefined {
	const tags: unknown[] = [];
	const lists = rendered ? payload.segments.map((segment) => segment.head) : undefined;
	for (const [depth, segment] of payload.segments.entries()) {
		const head = (lists == null ? (segment.head ?? []) : segmentHead(lists, depth)).filter(
			(descriptor) => isDocumentTag(descriptor) === (kind === "document"),
		);
		for (const descriptor of head) {
			for (const [name, value] of Object.entries(descriptor)) {
				const text = valueText(value);
				if (text === false) {
					return undefined;
				}
				// Why no name for no value: each attribute is then three strings, so no two lists of tags
				// give the same text.
				if (text != null) {
					tags.push(name, ...text);
				}
			}
			// The end of a tag.
			tags.push(0);
		}
		// The end of a segment's tags, then its scripts.
		tags.push(1, (kind === "placed" ? segmentJsonLd.get(segment) : undefined) ?? 0);
	}
	return JSON.stringify(tags);
}

/**
 * Whether a tag that stays in its segment has a key, so a deeper segment's tag can replace it: a
 * link that is the canonical link and also a stylesheet, or has no `href`.
 */
function placedKeyed(payload: Payload): boolean {
	return payload.segments.some(
		(segment) =>
			segment.head?.some(
				(descriptor) => !isDocumentTag(descriptor) && headKeys(descriptor).length > 0,
			) === true,
	);
}

/**
 * What each layout of a document got from its loader, one letter for each: `u` for `undefined`, `n`
 * for `null`, and `d` for data. Why `u` and `n` apart: `useRouteLoaderData` returns the value.
 */
function layoutData(payload: Payload): string {
	return payload.segments
		.slice(0, -1)
		.map((layout) => {
			// oxlint-disable-next-line ebi/prefer-null-check -- `undefined` and `null` differ here: `useRouteLoaderData` returns the value.
			if (layout.data === undefined) {
				return "u";
			}
			return layout.data == null ? "n" : "d";
		})
		.join("");
}

/**
 * The page of a request that takes its layouts from the build's document, or `undefined` when the
 * request must render them.
 *
 * Why the build's layouts are correct: their Flight text is of the render that made the shell's
 * HTML, so the two hold the same output, such as each `useId`. The build kept the text only for a
 * client page whose layouts have no `dynamic()` hole, read no `nonce()` and no `isPrerendering()`,
 * and got no loader data, so it holds no value of a request and none of the build alone. Each loader and each `meta` still runs for the request. A layout
 * that gets other data than at build time renders for the request.
 *
 * `sameTags` is whether the request's document tags are the build's. If not, the page takes the
 * `head` of each layout from the request. Why `isJson`: the browser reads them from JSON text.
 */
function builtPage({
	shell,
	payload,
	sameTags,
}: {
	shell: NonNullable<PprManifest[string]>;
	payload: Payload;
	sameTags: boolean;
}): BuiltPage | undefined {
	const page = payload.segments.at(-1);
	// Why not with holes: a page with `dynamic` routes takes the build's segments in `holeDocument`
	// only, where the keys match the build's. Here the request renders each segment.
	if (
		shell.built == null ||
		shell.built.holes != null ||
		page == null ||
		layoutData(payload) !== shell.built.data
	) {
		return undefined;
	}
	const heads = sameTags
		? undefined
		: payload.segments.slice(0, -1).map((layout) => layout.head ?? null);
	if (heads != null && !isJson(heads)) {
		return undefined;
	}
	return {
		leaf: payload.leaf,
		key: page.key,
		url: payload.url,
		client: true,
		...(payload.queries != null && { sent: [], queried: payload.queries.map((item) => item.id) }),
		...(heads != null && { heads }),
	};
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

if (import.meta.env.DEV) {
	for (const warning of rootPrefetchWarnings(routes)) {
		// oxlint-disable-next-line no-console -- a dev warning; Vite shows the console output.
		console.warn(warning);
	}
}

/** The compiled route table. Each request matches with it and parses no pattern. */
const findMatches = compileRoutes(routes);

/** The server's default time budget for a route's streamed queries on a document load. */
const QUERY_BUDGET_MS = 300;

/**
 * The JSON-LD descriptors of a `meta` list as the text of their scripts, each with its place in the
 * list. Why text, made here: the segment renders later, and the app can change its objects by then.
 */
function jsonLdTexts(
	meta: readonly MetaDescriptor[] | undefined,
): readonly { index: number; text: string }[] {
	return (meta ?? []).flatMap((descriptor, index) =>
		"script:ld+json" in descriptor
			? [
					{
						index,
						// `JSON.stringify` output holds no markup that could close the tag except `</`.
						text: JSON.stringify(descriptor["script:ld+json"]).replaceAll("</", String.raw`<\/`),
					},
				]
			: [],
	);
}

/**
 * A JSON-LD script in the page. Why here: the router renders each other `meta` tag into the head,
 * and React puts no `<script>` in the head.
 */
function jsonLdElement({ index, text }: { index: number; text: string }): ReactElement {
	return (
		<script
			key={index}
			type="application/ld+json"
			// oxlint-disable-next-line react/no-danger -- JSON-LD must be raw JSON, and `jsonLdTexts` escapes `</`.
			dangerouslySetInnerHTML={{ __html: text }}
		/>
	);
}

type ServerProps = { params: Match["params"]; loaderData: unknown; actionData: unknown };
type ServerComponent = ComponentType<ServerProps>;

/**
 * The component of a route, and for a `dynamic` route a report of a `Response` that it throws when it renders,
 * such as with `notFound()`. Why: such a component refuses the visitor after the queries of the
 * routes under it started. Flight gives its `onError` no component, so the report says which route
 * refused, and the document ends those queries (#234). Why only a `Response`: each other thrown
 * value passes through as it is, also the signal of a component that suspends with `use()`.
 *
 * In development, a `Response` from a layout becomes `EBI_DYNAMIC_RENDER_RESPONSE`. Why only a
 * layout: the routes under it are behind its check. Why only in development: the page still works
 * in production, and the error tells the developer to move the check into the loader.
 */
function watchRefusal(
	Component: ServerComponent,
	route: RouteDef,
	report: ((refusal: Response) => void) | undefined,
): ServerComponent {
	// Why the check: with no reader of the report, only development has a use for the watch.
	if (route.dynamic !== true || (report == null && !import.meta.env.DEV)) {
		return Component;
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a server component is a function, also when its type says that a class can be one.
	const render = Component as (props: ServerProps) => ReactNode | Promise<ReactNode>;
	const thrown = (error: unknown): unknown => {
		if (!(error instanceof Response)) {
			return error;
		}
		report?.(error);
		return import.meta.env.DEV && route.children != null
			? new EbiError({ code: "EBI_DYNAMIC_RENDER_RESPONSE", detail: `route \`${route.id}\`` })
			: error;
	};
	return function DynamicRoute(props): ReactNode | Promise<ReactNode> {
		try {
			const rendered = render(props);
			return rendered instanceof Promise
				? rendered.catch((error: unknown) => {
						throw thrown(error);
					})
				: rendered;
		} catch (error) {
			throw thrown(error);
		}
	};
}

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
	if (module.HydrateFallback != null && !isClientReference(module.HydrateFallback)) {
		throw new EbiError({ code: "EBI_FALLBACK_NOT_CLIENT", detail: `route \`${route.id}\`` });
	}
}

/**
 * Checks each server module, and tells whether a prerendered `sitemap()` reads the build's `noindex`
 * pages. Why each module: a route that is not prerendered must fail the build too, not its first
 * request. Why the answer: an app with no such sitemap must not pay for the `noindex` check, which
 * calls each PPR page's `headers`.
 */
async function checkServerModules(): Promise<boolean> {
	let readsNoindex = false;
	for (const route of walkRoutes(routes)) {
		if (typeof route.server === "function") {
			// Why in the route's name: a module-level read of `process.env` runs here, once.
			const load = route.server;
			const module = await prerenderRoute.run(route.id, async () => load());
			checkServerModule(route, module);
			// oxlint-disable-next-line typescript/unbound-method -- the check reads a mark, and calls nothing.
			const { loader } = module;
			readsNoindex ||=
				route.kind === "resource" &&
				route.prerender === true &&
				typeof loader === "function" &&
				READS_NOINDEX in loader;
		}
	}
	return readsNoindex;
}

/**
 * The segment of a client route: the router renders it from the route's module, after the server
 * checks its search params. It has no element, so it is the same from the server and in the browser.
 */
function clientSegment(match: Match, url: URL): Segment {
	const { route, params, key } = match;
	const segment = { id: route.id, key, element: null };
	// Why check here: the browser renders a client route, but the server must send the 400 for
	// invalid search params before a PPR shell goes out with a 200.
	try {
		routeSearch(route, url.search);
	} catch (error) {
		const routeError = routeErrorOf(error, { dev: import.meta.env.DEV });
		// Why: a schema that throws in a prerender fails the build, as a loader error does.
		if (routeError.kind === "error" && isPrerendering()) {
			if (error instanceof EbiError) {
				throw error;
			}
			// oxlint-disable-next-line no-console -- the cause of the build error.
			console.error(error);
			throw new EbiError({ code: "EBI_PRERENDER_ROUTE_ERROR", detail: `route \`${route.id}\`` });
		}
		// Why: the routes' `headers` then stop at the boundary that renders this error.
		scope.getStore()?.routeHeaders?.failed.add(route.id);
		// Why: a `search` schema that rejects the query is a 400, but one that throws is a server error.
		return {
			...segment,
			element: null,
			error:
				routeError.kind === "error"
					? { ...routeError, digest: logServerError(error, { routeId: route.id, params }) }
					: routeError,
		};
	}
	return segment;
}

/** The segment of a route that failed on a request: `boundary`, the route's `ErrorBoundary`, renders the error. */
function failedSegment(match: Match, thrown: unknown, boundary: unknown): Segment {
	const { route, params, key } = match;
	keepRouteError(thrown, route);
	// Why: the routes' `headers` then stop at the boundary that renders this error.
	scope.getStore()?.routeHeaders?.failed.add(route.id);
	const error = routeErrorOf(thrown, { dev: import.meta.env.DEV });
	return {
		id: route.id,
		key,
		element: null,
		boundary,
		error:
			error.kind === "error"
				? { ...error, digest: logServerError(thrown, { routeId: route.id, params }) }
				: error,
	};
}

/** Renders one segment. Server routes run their loader; client routes render a reference the browser can build itself. */
async function routeSegment({
	match,
	url,
	request,
	actionData,
	actionError,
	sample = false,
	onRefusal,
}: {
	match: Match;
	url: URL;
	request: Request;
	actionData?: unknown;
	/** What the action threw, other than a redirect. The segment renders it as its error. */
	actionError?: { thrown: unknown } | undefined;
	/** Whether the params are stand-ins of the build. A loader that reads one fails the build. */
	sample?: boolean;
	/** Gets the `Response` that the component of a `dynamic` route throws when it renders (see `watchRefusal`). */
	onRefusal?: ((refusal: Response) => void) | undefined;
}): Promise<Segment> {
	const { route, params, key } = match;
	if (route.client != null) {
		return clientSegment(match, url);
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
		return failedSegment(match, thrown, boundary);
	};
	if (actionError != null) {
		const { thrown } = actionError;
		if (!(thrown instanceof Response)) {
			return failed(thrown);
		}
		// Why here: the leaf's headers then go out after its layouts' headers.
		keepErrorHeaders(thrown, route);
		scope.getStore()?.routeHeaders?.error.set(route.id, new Headers(thrown.headers));
		// Why a new `Response`: the error keeps only the status, not a `Location` for another body.
		return failed(new Response(null, { status: thrown.status, statusText: thrown.statusText }));
	}
	let loaderData: unknown;
	try {
		const load = async (): Promise<unknown> =>
			module.loader?.({
				params: sample ? loaderParams(params, route.id) : params,
				search: routeSearch(route, url.search),
				request,
				url,
			});
		// Why only in a prerender: the build notes which `.env` values each loader reads.
		loaderData = await (scope.getStore()?.prerender == null
			? load()
			: prerenderRoute.run(route.id, load));
	} catch (error) {
		// A redirect goes to the handler. Each other error renders the nearest `ErrorBoundary`.
		if (isRedirect(error)) {
			throw buildRedirect(error, route);
		}
		return failed(error);
	}
	if (isData(loaderData)) {
		addResponseInit(loaderData.init, `route \`${route.id}\``);
		keepLoaderHeaders(route, loaderData.init.headers);
		loaderData = loaderData.data;
	}
	if (loaderData instanceof Response) {
		if (!isRedirect(loaderData)) {
			return failed(loaderData);
		}
		// oxlint-disable-next-line typescript/only-throw-error -- a returned `Response` is a redirect; the handler catches it and sends it.
		throw buildRedirect(loaderData, route);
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
	const own = module.default as ServerComponent;
	const Component = watchRefusal(own, route, onRefusal);
	const jsonLd = jsonLdTexts(meta);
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
				{jsonLd.map((script) => jsonLdElement(script))}
				<Component params={params} loaderData={loaderData} actionData={actionData} />
			</RouteData>
		),
	};
	if (jsonLd.length > 0) {
		segmentJsonLd.set(
			segment,
			jsonLd.map((script) => script.text),
		);
	}
	return segment;
}

/** The server exports of a `dynamic` route that render beside its loader: its fallback and its boundary. */
async function dynamicParts(
	route: RouteDef,
): Promise<{ fallback: unknown; boundary: unknown; handle: unknown }> {
	// Why: with no `dynamic` route in the table, the build drops this code and its client parts.
	if (!EBI_DYNAMIC_ROUTES) {
		throw new EbiError({ code: "EBI_DYNAMIC_SCAN", detail: `route \`${route.id}\`` });
	}
	if (route.client != null || typeof route.server !== "function") {
		// Why: a client route has no loader to wait for, and the browser renders it.
		throw new EbiError({ code: "EBI_DYNAMIC_CLIENT_ROUTE", detail: `route \`${route.id}\`` });
	}
	const module = await serverModule(route.server);
	// Why the handle: a breadcrumb above the hole reads it from the shell on, before the loader ends.
	return {
		fallback: module.HydrateFallback,
		boundary: module.ErrorBoundary,
		handle: module.handle,
	};
}

/**
 * Renders one segment, as `routeSegment`. A `dynamic` route renders as a hole in a prerender: the
 * build runs no loader and no `meta` of it, and the router's server render waits at its segment, so
 * the PPR shell holds its fallback. Why a status or a header fails on a request: on a PPR page the
 * loader runs after the shell's headers went out, and a navigation must answer as the document.
 */
async function renderSegment(args: Parameters<typeof routeSegment>[0]): Promise<Segment> {
	const { route, key } = args.match;
	if (route.dynamic !== true) {
		return routeSegment(args);
	}
	const { fallback, boundary, handle: routeHandle } = await dynamicParts(route);
	const store = scope.getStore();
	// Why not `isPrerendering()`: it marks the render as one for the build only, and ebi's own read
	// must not stop a request from taking the build's segments.
	if (store?.prerender != null) {
		store.prerender.holeReached = true;
		return {
			id: route.id,
			key,
			handle: routeHandle,
			dynamic: { fallback, pending: true },
			element: null,
		};
	}
	// Why only for a loader: an action's status and headers go out with its response, as for any route.
	if (args.actionError != null || args.request.method !== "GET") {
		return { ...(await routeSegment(args)), dynamic: { fallback } };
	}
	const failed = (): Segment => {
		const error = new EbiError({ code: "EBI_DYNAMIC_HEADERS", detail: `route \`${route.id}\`` });
		return {
			...failedSegment(args.match, error, boundary),
			handle: routeHandle,
			dynamic: { fallback },
		};
	};
	// Why its own header maps too: the routes' `headers` must not send what the loader set.
	const response: { headers: Headers; status?: number } = { headers: new Headers() };
	let segment: Segment;
	try {
		if (store == null) {
			segment = await routeSegment(args);
		} else {
			const own: Scope = { ...store, response };
			delete own.routeHeaders;
			segment = await scope.run(own, async () => routeSegment(args));
		}
	} catch (error) {
		// Why here: a document and a navigation refuse the redirect's cookie the same way.
		if (error instanceof Response && error.headers.getSetCookie().length > 0) {
			return failed();
		}
		throw error;
	}
	if (response.status != null || [...response.headers.keys()].length > 0) {
		return failed();
	}
	// Why in development only: there each `dynamic` route's tags fail before a PPR page loses them.
	if (
		import.meta.env.DEV &&
		segment.head?.some((descriptor) => isDocumentTag(descriptor)) === true
	) {
		throw new EbiError({ code: "EBI_DYNAMIC_DOCUMENT_TAGS", detail: `route \`${route.id}\`` });
	}
	return { ...segment, dynamic: { fallback } };
}

function ignoreRejection(): void {
	// The reader of the promise gets its error.
}

/**
 * The declared queries of each matched route that declares some, layouts first, each with its
 * route's time budget. Why a layout's too: the browser runs the `prefetch` of each route of a path,
 * and the document must hold the same data. Why a promise for each route: a route waits for its own
 * queries only, and the error of a `prefetch` that threw goes to that route's boundary.
 *
 * `signalAt` gives the signal that ends the queries of the route at a place in `matches`, when
 * that is not the request's signal alone (see `holeQueries`).
 */
function serverQueries(
	matches: readonly Match[],
	{
		url,
		request,
		signalAt,
	}: { url: URL; request: Request; signalAt?: (index: number) => AbortSignal | undefined },
): RouteQueries[] | null {
	const declaring = matches.flatMap((match, index) =>
		match.route.prefetch == null ? [] : [{ ...match, index }],
	);
	// Why only for two routes or more: one route's queries then need no text of their keys.
	const running: RunningQueries | undefined = declaring.length > 1 ? new Map() : undefined;
	const queries = declaring.flatMap(({ route, params, index }): RouteQueries[] => {
		let parsed: unknown;
		try {
			parsed = routeSearch(route, url.search);
		} catch {
			// Invalid search params: the page's segment already carries the 400, so its queries do not run.
			return [];
		}
		const entries = routeQueries({
			// Why no async function: it adds a promise for each route that returns nothing.
			prefetch: (args): void | Promise<void> => route.prefetch?.(args),
			params,
			search: parsed,
			budgetMs: route.queryTimeoutMs ?? QUERY_BUDGET_MS,
			// Why: a late query that ignores its own signal must not hold a response that has no reader.
			signal: signalAt?.(index) ?? request.signal,
			running,
		});
		// Why: the render reads the promise later, such as after the ssr module loads, and a rejection
		// with no handler until then stops Node. The render still gets the error of a `prefetch` that threw.
		entries.catch(ignoreRejection);
		return [{ id: route.id, entries }];
	});
	// `null` means no route declares queries, so the document has no hole to wait for.
	return queries.length === 0 ? null : queries;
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
}): Promise<Payload> {
	// Why before the loaders: the queries start with them, so a document loses no time. Why none in
	// a prerender: the build has no data, and the ssr side puts the hole in their place. Why not the
	// page's after an action's error: the error is on the page's segment, so the page does not render.
	const gated = prerendering
		? null
		: gatedQueries(actionError == null ? matches : matches.slice(0, -1), { url, request });
	let segments: Segment[];
	try {
		segments = await renderInOrder(matches, async (match) =>
			renderSegment({
				match,
				url,
				request,
				...(match === leaf && { actionData, actionError }),
				sample: sample && match === leaf,
			}),
		);
	} catch (error) {
		// Why: a redirect or a server error sends no document, so no query has a reader.
		gated?.closeFrom(0);
		throw error;
	}
	// Why only the routes above the first segment that failed: that route and each route under it do
	// not render. A layout whose loader refuses the visitor, such as with a 403, must not send the
	// data of the pages under it. The routes above render.
	const failedAt = segments.findIndex((segment) => segment.error != null);
	return {
		segments,
		leaf: { id: leaf.route.id, params: leaf.params },
		queries: (failedAt === -1 ? gated?.queries : gated?.closeFrom(failedAt)) ?? null,
		url: url.pathname + url.search,
		segmentDirectory,
	};
}

/**
 * Why a gate's queries end: a route above them did not render. Why one value: the error report of a
 * render must tell it from an error of the app (see `holeDocument`).
 */
const GATE_CLOSED = new DOMException("A route above the query did not render.", "AbortError");

/**
 * The signal of a gate's queries: it aborts when `gate` aborts, and when the request ends. Why not
 * `AbortSignal.any`: in Node 26 one call takes about 5 µs, against 0.3 µs for a listener (200,000
 * calls of each in a loop), and its weak references add work for the garbage collector. Each
 * document with queries would pay that.
 */
function gateSignal(request: Request, gate: AbortController): AbortSignal {
	const { signal } = request;
	if (signal.aborted) {
		gate.abort(signal.reason);
	} else {
		signal.addEventListener(
			"abort",
			() => {
				gate.abort(signal.reason);
			},
			{ once: true },
		);
	}
	return gate.signal;
}

/**
 * The queries of a full render, with a way to end those behind a gate. They start before the
 * loaders end. A route whose loader redirects or fails is a gate, as a `dynamic` route is in
 * `holeQueries`: `closeFrom` aborts the queries of the route at that place in `matches` and of each
 * route under it, and returns the queries of the routes above. So the visitor does not get the data
 * of a route that did not render, and a query that misses its budget ends with the gate and not at
 * its deadline. Returns `null` when no route declares queries.
 */
function gatedQueries(
	matches: readonly Match[],
	{ url, request }: { url: URL; request: Request },
): { queries: RouteQueries[]; closeFrom: (index: number) => RouteQueries[] | null } | null {
	// Why not made until a route declares queries: most documents have none.
	let gates: Map<number, AbortController> | undefined;
	const queries = serverQueries(matches, {
		url,
		request,
		signalAt: (index) => {
			const gate = new AbortController();
			(gates ??= new Map()).set(index, gate);
			return gateSignal(request, gate);
		},
	});
	if (queries == null) {
		return null;
	}
	return {
		queries,
		closeFrom: (from) => {
			for (const [index, gate] of gates ?? []) {
				if (index >= from) {
					gate.abort(GATE_CLOSED);
				}
			}
			const open = queries.filter(
				({ id }) => matches.findIndex((match) => match.route.id === id) < from,
			);
			return open.length === 0 ? null : open;
		},
	};
}

/**
 * A loader's redirect, or the build error for it in a prerender. Why: the build has no handler to send
 * the redirect, and a `Response` that reaches Vite prints as `[object Response]`, with no route.
 */
function buildRedirect(redirect: Response, route: RouteDef): unknown {
	if (!isPrerendering()) {
		return redirect;
	}
	return new EbiError({
		code: "EBI_PRERENDER_ROUTE_ERROR",
		detail: `route \`${route.id}\` redirected to \`${redirectTarget(redirect)}\` at build time`,
	});
}

/**
 * The path of a redirect's `Location`, for a build log. Why no query or hash: a signed URL keeps its
 * credentials there, and a build log goes to CI.
 */
function redirectTarget(redirect: Response): string {
	const location = redirect.headers.get("location") ?? "";
	return location.split(/[?#]/u, 1)[0] ?? "";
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
	const failures = settled.flatMap((result, index) => {
		const error: unknown = result.status === "rejected" ? result.reason : undefined;
		return result.status === "rejected" ? [{ error, match: matches[index] }] : [];
	});
	const [first] = failures;
	if (first != null) {
		// Why each failure: the first one decides the response, but each other one is a server error
		// too, such as a second module that fails to load. Each keeps its own route.
		for (const { error, match } of failures) {
			const route = match == null ? {} : { routeId: match.route.id, params: match.params };
			if (error === first.error) {
				if (match != null) {
					markRoute(error, { routeId: match.route.id, params: match.params });
				}
			} else {
				reportServerError(error, route, store);
			}
		}
		throw first.error;
	}
	return settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
}

const htmlHeaders = {
	"content-type": "text/html;charset=utf-8",
	"cache-control": "private, no-store",
};

/** What a report needs from the request's scope. */
type ReportScope = Pick<Scope, "request" | "onError" | "reported">;

/**
 * Whether an error is not a new server error: a thrown `Response`, or an error whose digest ebi
 * wrote. Why: React gives the HTML render a new copy of each Flight error.
 */
function isRouteOutcome(error: unknown): boolean {
	if (error instanceof Response) {
		return true;
	}
	const digest = digestOf(error);
	return (
		digest != null && (digest.startsWith(SERVER_ERROR_DIGEST) || decodeErrorDigest(digest) != null)
	);
}

/** The string `digest` of an error, or `undefined`. Why the catch: a getter can throw. */
function digestOf(error: unknown): string | undefined {
	try {
		const digest: unknown =
			typeof error === "object" && error != null && "digest" in error ? error.digest : undefined;
		return typeof digest === "string" ? digest : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Gives a server error that ebi caught to the routes file's `handleError`, or logs it when the file
 * has none, and gives it to the host. Each error goes out once for each request. Why `store` as an
 * argument: a stream can fail after the handler returns, outside the request's scope.
 */
function reportServerError(
	error: unknown,
	{ routeId, params, digest }: { routeId?: string | undefined; params?: Params; digest?: string },
	store: ReportScope | undefined,
): void {
	if (isRouteOutcome(error)) {
		return;
	}
	// Why for each request: an app can throw one module-level error on each request.
	const seen = store == null ? undefined : (store.reported ??= new Map());
	if (seen?.has(error) === true) {
		return;
	}
	seen?.set(error, digest);
	store?.onError?.(error);
	if (handleError == null || store == null) {
		// oxlint-disable-next-line no-console -- with no `handleError`, the log is the only sink.
		console.error(...(digest == null ? [] : [`[ebi] ${digest}`]), error);
		return;
	}
	const hookFailed = (hookError: unknown): void => {
		// oxlint-disable-next-line no-console -- a broken hook must not hide the error it got.
		console.error("[ebi] handleError threw", hookError, error);
	};
	try {
		const info = {
			request: store.request,
			params: params ?? pageParams(store.request),
			routeId,
			digest,
		};
		const result: unknown = handleError(error, info);
		// Why the catch: an async hook that rejects must not stop the server. Why not `instanceof`: a
		// promise from another realm, such as a `vm` context, is not an instance of this `Promise`.
		if (typeof result === "object" && result != null && "then" in result) {
			// oxlint-disable-next-line promise/no-promise-in-callback -- not a callback: the rule reads the first parameter, `error`, as one.
			Promise.resolve(result).catch(hookFailed);
		}
	} catch (hookError) {
		hookFailed(hookError);
	}
}

/** The params of the page that a request asks for, also for a navigation payload. */
function pageParams(request: Request): Params {
	const url = new URL(request.url);
	const path = url.pathname.endsWith(`/${PAYLOAD_SEGMENT}`)
		? url.pathname.slice(0, -PAYLOAD_SEGMENT.length - 1) || "/"
		: url.pathname;
	// Why the catch: the error can come from the match itself, such as a param it cannot decode.
	try {
		return findMatches(path + url.search)?.at(-1)?.params ?? {};
	} catch {
		return {};
	}
}

/**
 * Keeps the route of an error that goes to the handler, for its report there. Why in the request's
 * scope: two requests can throw one error object, each from its own route.
 */
function markRoute(error: unknown, route: { routeId: string; params: Params }): void {
	scope.getStore()?.failedRoutes?.set(error, route);
}

function routeOf(error: unknown, store: Scope): { routeId?: string; params?: Params } {
	return store.failedRoutes?.get(error) ?? {};
}

/**
 * Reports a server error with a new id, and returns the id. The id goes in the error's `digest`,
 * which `useRouteError()` returns, so a log line can be found from a report of the page. An error
 * that the request reported already keeps its id.
 */
function logServerError(
	error: unknown,
	info: { routeId?: string | undefined; params?: Params } = {},
	store: ReportScope | undefined = scope.getStore(),
): string {
	const own = digestOf(error);
	if (own?.startsWith(SERVER_ERROR_DIGEST) === true) {
		return own;
	}
	const digest = SERVER_ERROR_DIGEST + crypto.randomUUID().slice(0, 8);
	// Why: an error that the HTML render reported has no digest yet, and gets this one.
	if (store?.reported?.has(error) === true) {
		const known = store.reported.get(error) ?? digest;
		store.reported.set(error, known);
		return known;
	}
	reportServerError(error, { ...info, digest }, store);
	return digest;
}

/**
 * Gives a thrown `Response`, such as `notFound()`, a digest that the browser can decode, and reports
 * each other error. Why report here: an `onError` replaces React's own log, and in production the
 * SSR render sees only a generic copy of the error.
 */
function flightOptions(): { onError: (error: unknown) => string } {
	const store = scope.getStore();
	return { onError: (error) => errorDigest(error) ?? logServerError(error, {}, store) };
}

/** Reports an error that a component threw in the HTML render, which has no digest. */
function htmlErrorReporter(): (error: unknown) => void {
	const store = scope.getStore();
	return (error) => {
		reportServerError(error, {}, store);
	};
}

/**
 * The queries of a `BuiltPage` for the ssr side: their JSON text, or their Flight data when JSON
 * cannot hold them. Why Flight then: it sends a value such as a `Date`, the promise of a query that
 * missed its budget, and the error of a `prefetch` that threw.
 */
async function queryData(
	queries: readonly RouteQueries[],
): Promise<string | ReadableStream<Uint8Array>> {
	const lists: QueryEntry[][] = [];
	try {
		// Why in order: each promise runs already and has a rejection handler (see `serverQueries`).
		for (const item of queries) {
			// oxlint-disable-next-line no-await-in-loop -- see above.
			lists.push(await item.entries);
		}
		if (
			lists.every((entries) => entries.every((entry) => entry.ok)) &&
			isJson(lists, { exact: true })
		) {
			return JSON.stringify(lists);
		}
	} catch {
		// Flight sends the error to the boundary of the route.
	}
	return renderToReadableStream(
		Array.from(queries, async (item) => item.entries),
		flightOptions(),
	);
}

/** The answer to a navigation or a submit, in the format that `payloadResponse` picks. */
function answerResponse(payload: NavPayload, request: Request): Response {
	return payloadResponse(payload, {
		request,
		flight: (answer) => renderToReadableStream(answer, flightOptions()),
	});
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
		// Why not the content type: the render sets it, and the client reads a payload by it.
		if (
			name !== "set-cookie" &&
			name !== "content-type" &&
			!(keepsOwn && response.headers.has(name))
		) {
			// Why `Vary` adds: a payload varies on `Accept`, and a loader's `Vary` must not end that.
			headers[name === "vary" ? "append" : "set"](name, value);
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
 * The answer for a redirect that a loader or action returned or threw, or `null` for any
 * other value. Why the cookies: a redirect after a login or a logout sets the session, and the
 * client router follows only the location.
 */
function redirectPayload(value: unknown, request: Request): Response | null {
	const location = value instanceof Response ? value.headers.get("location") : null;
	// Why the status check: a 201 has a `Location` too, and it is not a redirect.
	if (!isRedirect(value) || location == null) {
		return null;
	}
	// A `redirectDocument` response asks the client for a document load.
	const reload = value.headers.has(RELOAD_DOCUMENT_HEADER);
	const response = answerResponse(
		{ segments: [], redirect: location, ...(reload && { reload }) },
		request,
	);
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
		return answerResponse({ segments: [], redirect: target.pathname + target.search }, request);
	}
	// Why a document load before the loaders: a cookie they set with no `Path` must get the page's
	// path, and no `Path` attribute can hold this one.
	if (documentCookiePath(target.pathname) == null) {
		return answerResponse(
			{ segments: [], redirect: target.pathname + target.search, reload: true },
			request,
		);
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
		return answerResponse({ segments }, request);
	} catch (error) {
		const redirect = redirectPayload(error, request);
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
	const module = await routeServerExports(leaf.route);
	if (module?.action == null) {
		throw new EbiError({ code: "EBI_ACTION_MISSING", detail: `route \`${leaf.route.id}\`` });
	}
	// Why a clone: the action may read the body itself, as React Router's actions do. Why only a form
	// body: a JSON or binary body is not form data, and the action reads it from `request`.
	let formData = new FormData();
	if (FORM_BODY.test(request.headers.get("content-type") ?? "")) {
		// Why outside the `try`: a clone throws for a body that the host read already. That is a
		// server error, which goes to `handleError`.
		const copy = request.clone();
		try {
			formData = await copy.formData();
		} catch {
			// Why a 400: a body that does not parse as its `Content-Type` says, such as a multipart body
			// with no boundary, is the sender's mistake. The action does not run, and no server error
			// goes to `handleError`.
			// oxlint-disable-next-line typescript/only-throw-error -- the caller renders a thrown `Response` as the leaf's error, with its status.
			throw new Response(null, { status: 400 });
		}
	}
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
	// Why these: a client retries by `Retry-After`, and a 401 carries its challenge (RFC 9110).
	for (const name of ["retry-after", "www-authenticate"]) {
		const value = response.headers.get(name);
		if (value != null) {
			headers.set(name, value);
		}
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
		markRoute(error, { routeId: match.route.id, params: match.params });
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

type ResponseInit = { headers: Headers; status?: number };

/** The name, value, path, and expiry of a `Set-Cookie` line, or `undefined` for a bad line. */
function setCookieOf(
	line: string,
): { name: string; value: string; path: string | undefined; gone: boolean } | undefined {
	const [pair = "", ...attributes] = line.split(";");
	const at = pair.indexOf("=");
	if (at <= 0) {
		return undefined;
	}
	const options = new Map(
		attributes.map((attribute) => {
			const split = attribute.indexOf("=");
			return split === -1
				? [attribute.trim().toLowerCase(), ""]
				: [attribute.slice(0, split).trim().toLowerCase(), attribute.slice(split + 1).trim()];
		}),
	);
	// Why the check: a browser ignores a `Max-Age` that is not a number, and reads `Expires` instead.
	const raw = options.get("max-age");
	const maxAge = raw != null && /^-?\d+$/u.test(raw) ? Number(raw) : undefined;
	const expires = options.get("expires");
	return {
		name: pair.slice(0, at).trim(),
		value: pair.slice(at + 1).trim(),
		path: options.get("path") || undefined,
		gone:
			(maxAge != null && maxAge <= 0) ||
			(maxAge == null && expires != null && Date.parse(expires) <= Date.now()),
	};
}

/**
 * The request that the loaders read after an action: a GET with the cookies that the action set.
 * Why: the browser sends those cookies on its next request, so a loader must read them now too.
 */
function afterAction(request: Request, url: URL, set: Headers): Request {
	const headers = new Headers(request.headers);
	headers.delete("content-type");
	headers.delete("content-length");
	// Why a list in the request's order: two cookies can share a name with different paths, and the
	// browser sends the more specific one first.
	let jar = (request.headers.get("cookie") ?? "")
		.split(";")
		.map((pair) => pair.trim())
		.filter((pair) => pair.indexOf("=") > 0);
	for (const line of set.getSetCookie()) {
		const cookie = setCookieOf(line);
		const path = cookie?.path ?? "/";
		// A cookie for another path does not reach this page. Why the slash: `/tal` does not match `/tally`.
		const reaches =
			url.pathname === path || url.pathname.startsWith(path.endsWith("/") ? path : `${path}/`);
		if (cookie != null && reaches) {
			jar = jar.filter((pair) => pair.slice(0, pair.indexOf("=")) !== cookie.name);
			if (!cookie.gone) {
				jar.push(`${cookie.name}=${cookie.value}`);
			}
		}
	}
	headers.delete("cookie");
	if (jar.length > 0) {
		headers.set("cookie", jar.join("; "));
	}
	return new Request(url, { headers });
}

/**
 * The answer to a client submit with no redirect. Why each server segment after a success: the
 * action can change what a layout shows, such as a name in the header or a session that its loader
 * checks. Why only the leaf after an error or a 4xx or 5xx: the action changed nothing, as React
 * Router's default assumes.
 */
async function actionAnswer({
	request,
	url,
	matches,
	leaf,
	actionData,
	actionError,
	actionInit,
}: {
	request: Request;
	url: URL;
	matches: readonly Match[];
	leaf: Match;
	actionData: unknown;
	actionError: { thrown: unknown } | undefined;
	actionInit: ResponseInit;
}): Promise<Response> {
	const changed = actionError == null && (actionInit.status ?? 200) < 400;
	// A fetcher stays on its page, which runs its loaders again in its own request, so the answer
	// needs no segment.
	if (request.headers.has("x-ebi-fetcher") && actionError == null) {
		addResponseInit(actionInit, `route \`${leaf.route.id}\``);
		return answerResponse(
			{ segments: [], actionData, ...(changed && { revalidate: true }) },
			request,
		);
	}
	// A POST from another page asks for each segment, since it shows none of them.
	const all = changed || request.headers.get("x-ebi-page") === "all";
	const read = changed ? afterAction(request, url, actionInit.headers) : request;
	const render = async (): Promise<Segment[]> =>
		renderInOrder(
			all ? matches.filter((match) => match.route.client == null) : [leaf],
			async (match) => {
				if (match !== leaf) {
					return renderSegment({ match, url, request: read });
				}
				// Why here: the action's status and headers win over its layouts', and the page's own
				// loader still wins over its action, as before.
				addResponseInit(actionInit, `route \`${leaf.route.id}\``);
				return renderSegment({ match, url, request: read, actionData, actionError });
			},
		);
	// Why the Flight stream in the scope too: a server component that reads `request()` renders while
	// it streams, and must see the same request as the loaders.
	const answer = async (): Promise<Response> => {
		const segments = await render();
		// Why: a log, a proxy, and a monitor read the status, as for the document POST and in React
		// Router. The client reads the body by its type, so a 401 or 403 here still renders the boundary.
		// Why only the action's own error: a layout that fails after a successful action keeps the
		// action's status, such as a 201, as in React Router, and a loader's 204 or 304 cannot have a body.
		const failed = actionError == null ? undefined : segments.at(-1)?.error;
		if (failed != null && statusOf(failed) >= 400) {
			addResponseInit({ status: statusOf(failed) }, `route \`${leaf.route.id}\``);
		}
		return answerResponse(
			{
				segments,
				...(actionError == null && { actionData }),
				// Why: a submit that a newer one replaced does not show this answer, but must reload the page.
				...(changed && { revalidate: true }),
			},
			request,
		);
	};
	const store = scope.getStore();
	return store == null ? answer() : scope.run({ ...store, request: read }, answer);
}

/** The answer to a client submit: the redirect, the action's own `Response`, or the segments. */
async function clientActionAnswer(args: Parameters<typeof actionAnswer>[0]): Promise<Response> {
	const { leaf, actionData, actionInit, request } = args;
	const redirect = redirectPayload(actionData, request);
	if (redirect != null) {
		addResponseInit(actionInit, `route \`${leaf.route.id}\``);
		return redirect;
	}
	// A `Response` is not Flight data; the client handles its status as it does middleware's.
	if (actionData instanceof Response) {
		addResponseInit(actionInit, `route \`${leaf.route.id}\``);
		return privateResponse(actionData);
	}
	return actionAnswer(args);
}

/** Keeps the headers that a loader set with `data()`, for the route's `headers`. */
function keepLoaderHeaders(route: RouteDef, headers: HeadersInit | undefined): void {
	// Why a copy: the route's `headers` must not change what the response sends.
	scope.getStore()?.routeHeaders?.loader.set(route.id, new Headers(headers));
}

/**
 * Keeps the headers of a `Response` that a loader threw or returned: its `Set-Cookie` and
 * `Retry-After` for the error page, as of an action's, and all of them for the route's `headers`.
 * Why not over an action's: the action path keeps the headers of the `Response` it threw first.
 */
function keepRouteError(thrown: unknown, route: RouteDef): void {
	if (!(thrown instanceof Response)) {
		return;
	}
	const recorded = scope.getStore()?.routeHeaders?.error;
	if (recorded != null && !recorded.has(route.id)) {
		recorded.set(route.id, new Headers(thrown.headers));
	}
	keepErrorHeaders(thrown, route);
}

/** Notes that ebi rendered the request's document, so the routes' `headers` apply to it. */
function markRendered(store: Scope | undefined): void {
	if (store?.routeHeaders != null) {
		store.routeHeaders.rendered = true;
	}
}

/** Starts to collect the headers of each route of a document, for the routes' `headers`. */
function collectRouteHeaders(matches: readonly Match[]): void {
	const store = scope.getStore();
	if (store != null) {
		store.routeHeaders = {
			matches,
			loader: new Map(),
			action: new Headers(),
			error: new Map(),
			failed: new Set(),
		};
	}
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
	collectRouteHeaders(matches);
	let actionData: unknown;
	let actionError: { thrown: unknown } | undefined;
	const actionInit: ResponseInit = { headers: new Headers() };
	if (request.method === "POST") {
		// Why before the action: a form on another site can POST here with the visitor's cookies (CSRF).
		const refused = foreignOrigin(request, url);
		if (refused != null) {
			return refused;
		}
		// Why apart: a client submit's answer applies the action's status and headers after its layouts'.
		const store = scope.getStore();
		const run = async (): Promise<unknown> => runAction(request, url, leaf);
		try {
			actionData =
				store?.response == null
					? await run()
					: await scope.run({ ...store, response: actionInit }, run);
			// Why: the leaf's `headers` gets the action's headers apart.
			if (store?.routeHeaders != null) {
				store.routeHeaders.action = actionInit.headers;
			}
		} catch (error) {
			const failure = actionFailure(error);
			if (failure instanceof Response) {
				return failure;
			}
			actionError = failure;
		}
		// A submit from the client router: answer with the segments, or the redirect.
		if (request.headers.get("x-ebi") === "action") {
			return clientActionAnswer({
				request,
				url,
				matches,
				leaf,
				actionData,
				actionError,
				actionInit,
			});
		}
		addResponseInit(actionInit, `route \`${leaf.route.id}\``);
		if (actionData instanceof Response) {
			return privateResponse(actionData);
		}
	}

	const shell = shellFor(request, url, leaf);
	// A page with `dynamic` routes: the shell goes out before any loader runs. Why not for a bot: it
	// reads the HTML, so it gets the whole page with its real tags and status (below).
	const holes = waitsForAll(request) ? undefined : builtHoles(shell, matches);
	if (shell?.built != null && holes != null) {
		return holeDocument({
			shell,
			built: shell.built,
			holes,
			matches,
			leaf,
			url,
			request,
			nonce,
		});
	}
	try {
		const payload = await documentPayload({
			url,
			request,
			matches,
			leaf,
			actionData,
			actionError,
		});
		const failed = payload.segments.find((segment) => segment.error != null)?.error;
		if (failed != null) {
			return await renderDocument(payload);
		}
		if (stitchable(shell)) {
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

/**
 * The segment of a `dynamic` route after a redirect that its loader or an outer `dynamic` loader
 * threw, once the PPR shell went out. The router follows the redirect in the browser. Why a key of
 * its own: the router must not reuse the segment as the route's, such as for the redirect's target.
 * Why a cookie fails: the shell's headers went out already.
 */
async function redirectSegment(match: Match, redirect: Response | undefined): Promise<Segment> {
	const { fallback, boundary, handle: routeHandle } = await dynamicParts(match.route);
	const to = redirect?.headers.get("location");
	// Why the scheme check: the `<noscript>` refresh would follow a `javascript:` URL.
	const protocol = to == null ? undefined : new URL(to, "http://ebi.invalid/").protocol;
	if (protocol != null && protocol !== "http:" && protocol !== "https:") {
		const error = new EbiError({
			code: "EBI_REDIRECT_SCHEME",
			detail: `route \`${match.route.id}\`: ${protocol}`,
		});
		return { ...failedSegment(match, error, boundary), handle: routeHandle, dynamic: { fallback } };
	}
	if (redirect != null && redirect.headers.getSetCookie().length > 0) {
		const error = new EbiError({
			code: "EBI_DYNAMIC_HEADERS",
			detail: `route \`${match.route.id}\``,
		});
		return { ...failedSegment(match, error, boundary), handle: routeHandle, dynamic: { fallback } };
	}
	return {
		id: match.route.id,
		key: `${match.key}#redirect`,
		handle: routeHandle,
		dynamic: {
			fallback,
			...(to != null && {
				redirect: { to, reload: redirect?.headers.has(RELOAD_DOCUMENT_HEADER) === true },
			}),
		},
		element: null,
	};
}

/**
 * The segments of a request's `dynamic` routes, one for each place in `holes`. Why each settles: a
 * failed route renders its boundary and the others hydrate. Why the outermost redirect wins over
 * each result, also above it: as on a document with no shell, the page is not shown.
 *
 * `closedAt` is the place in `matches` of the outermost `dynamic` route that does not render its
 * route: one whose loader failed, or the outermost one of all after a redirect. `undefined` when
 * each one renders.
 */
async function holeSegments({
	holes,
	matches,
	url,
	request,
	onRefusal,
}: {
	holes: readonly number[];
	matches: readonly Match[];
	url: URL;
	request: Request;
	/** Gets the place in `matches` of a `dynamic` route whose component threw a `Response`. */
	onRefusal: (index: number) => void;
}): Promise<{ segments: Segment[]; closedAt: number | undefined }> {
	const placed = holes.map((index) => {
		const match = matches[index];
		if (match == null) {
			throw new EbiError({ code: "EBI_NOT_FOUND", detail: url.pathname });
		}
		return match;
	});
	const settled = await Promise.allSettled(
		placed.map(async (match, at) =>
			renderSegment({
				match,
				url,
				request,
				onRefusal: () => {
					onRefusal(holes[at] ?? 0);
				},
			}),
		),
	);
	const redirectAt = settled.findIndex(
		(result) => result.status === "rejected" && isRedirect(result.reason),
	);
	const segments = await Promise.all(
		settled.map(async (result, at) => {
			// oxlint-disable-next-line typescript/no-non-null-assertion -- `settled` has one result for each place.
			const match = placed[at]!;
			// Why the outermost hole carries the redirect: a static layout between it and the route that
			// redirected can leave out its outlet, and the request renders nothing outside the holes.
			if (redirectAt !== -1) {
				const redirect = settled[redirectAt];
				return redirectSegment(
					match,
					at === 0 && redirect?.status === "rejected" && isRedirect(redirect.reason)
						? redirect.reason
						: undefined,
				);
			}
			if (result.status === "fulfilled") {
				return result.value;
			}
			const { fallback, boundary, handle: routeHandle } = await dynamicParts(match.route);
			return Object.assign(failedSegment(match, result.reason, boundary), {
				handle: routeHandle,
				dynamic: { fallback },
			});
		}),
	);
	// Why: a request resumes only the holes, so an error renders at or under the outermost one. With
	// no route boundary from there down, ebi's `HoleError` renders in the hole's place, for an error
	// of its loader and for one that its render throws.
	const outer = holes[0] ?? 0;
	for (const [at, segment] of segments.entries()) {
		const index = holes[at] ?? 0;
		if (!(await hasBoundary(matches.slice(outer, index + 1)))) {
			segment.dynamic = { ...segment.dynamic, errorPage: true };
		}
	}
	const closed = redirectAt === -1 ? segments.findIndex((segment) => segment.error != null) : 0;
	return { segments, closedAt: holes[closed] };
}

/**
 * The queries of a document with holes: those of each route of the page that declares some. The
 * queries start with the loaders of the `dynamic` routes, so a request loses no time.
 *
 * A route at or under a `dynamic` route gets its queries only after each `dynamic` route at or
 * above it rendered. Why: such a route is a gate, as one that reads the session. When its loader
 * redirects or fails, the routes under it do not render, and the visitor must not get their data.
 * Those routes then get an empty list, and the signal of their queries aborts, so a query that
 * misses its budget ends with the gate and not at its deadline. A route above each `dynamic` route
 * is not behind a gate, and its queries are those of each other document.
 *
 * `closeFrom` closes the gate of the `dynamic` route at a place in `matches`, and of each one under
 * it, at once. A component that throws a `Response` when it renders calls it. Why that is late: the
 * queries are in the stream of the segments, so data that left before the component threw is with
 * the visitor. The data of a query that ends after it is not sent.
 */
function holeQueries({
	holes,
	matches,
	rendered,
	url,
	request,
}: {
	holes: readonly number[];
	matches: readonly Match[];
	/** The result of `holeSegments`. */
	rendered: Promise<{ closedAt: number | undefined }>;
	url: URL;
	request: Request;
}): { queries: RouteQueries[] | null; closeFrom: (index: number) => void } {
	// One for each `dynamic` route: it ends the queries from that route down to the next one.
	const gates = holes.map(() => new AbortController());
	const signals = gates.map((gate) => gateSignal(request, gate));
	const queries = serverQueries(matches, {
		url,
		request,
		signalAt: (index) => signals[holes.findLastIndex((hole) => hole <= index)],
	});
	/** The place in `matches` of the outermost `dynamic` route that did not render its route. */
	let closedAt = Infinity;
	const closeFrom = (index: number): void => {
		closedAt = Math.min(closedAt, index);
		for (const [at, gate] of gates.entries()) {
			if ((holes[at] ?? 0) >= index) {
				gate.abort(GATE_CLOSED);
			}
		}
	};
	const closing = rendered
		.then(
			(segments) => segments.closedAt,
			// Why the outermost: with no segments, no `dynamic` route renders.
			() => holes[0],
		)
		.then((loaderClosedAt) => {
			if (loaderClosedAt != null) {
				closeFrom(loaderClosedAt);
			}
			return null;
		});
	const outer = holes[0] ?? 0;
	return {
		closeFrom,
		queries:
			queries?.map((own) => {
				const index = matches.findIndex((match) => match.route.id === own.id);
				if (index < outer) {
					return own;
				}
				// Why the check two times: a loader closes the gate before the queries end, so the list
				// must not wait for a query that never answers. A component can close it after that.
				const entries = closing
					.then(async () => (index >= closedAt ? [] : own.entries))
					.then((list) => (index >= closedAt ? [] : list));
				// Why: the render reads the promise later (see `serverQueries`).
				entries.catch(ignoreRejection);
				return { id: own.id, entries };
			}) ?? null,
	};
}

/** Whether a route among `matches` has an `ErrorBoundary` in its server module. */
async function hasBoundary(matches: readonly Match[]): Promise<boolean> {
	const modules = await Promise.all(
		matches.map(async ({ route }) =>
			typeof route.server === "function" ? serverModule(route.server) : undefined,
		),
	);
	return modules.some((module) => module?.ErrorBoundary != null);
}

/**
 * The document of a PPR page with `dynamic` routes (see `BuiltPage.holes`): the shell goes out at
 * once, and only the `dynamic` segments render for the request, then stream in. The other segments,
 * their loaders and `meta` included, are the build's. The queries of each route are the request's:
 * the build has no data of a query (see `holeQueries`).
 */
async function holeDocument({
	shell,
	built,
	holes,
	matches,
	leaf,
	url,
	request,
	nonce,
}: {
	shell: NonNullable<PprManifest[string]>;
	built: NonNullable<NonNullable<PprManifest[string]>["built"]>;
	holes: readonly number[];
	matches: readonly Match[];
	leaf: Match;
	url: URL;
	request: Request;
	nonce: string | undefined;
}): Promise<Response> {
	// Why a holder: the segments start first, and their components render after the queries exist.
	const gate: { closeFrom?: (index: number) => void } = {};
	const rendered = holeSegments({
		holes,
		matches,
		url,
		request,
		onRefusal: (index) => gate.closeFrom?.(index),
	});
	const { queries, closeFrom } = holeQueries({ holes, matches, rendered, url, request });
	gate.closeFrom = closeFrom;
	const data: HoleData = { segments: rendered.then(({ segments }) => segments), queries };
	data.segments.catch(ignoreRejection);
	const page: BuiltPage = {
		leaf: { id: leaf.route.id, params: leaf.params },
		key: leaf.key,
		url: url.pathname + url.search,
		holes: [...holes],
		...(leaf.route.client != null && { client: true }),
	};
	const html = await ssr();
	const flight = flightOptions();
	const body = html.resumeBuilt({
		shell,
		// Why a copy for each request: React writes to the state while it resumes.
		postponed: cloneJson(shell.postponed),
		nonce,
		// Why the build's tags: the request renders only the `dynamic` segments, after the shell.
		tags: shell.tags?.html,
		onServerError: htmlErrorReporter(),
		built,
		page,
		queries: null,
		holes: renderToReadableStream(data, {
			// Why not a report: a query that a closed gate ended is no error of the app.
			onError: (error: unknown) => (error === GATE_CLOSED ? "" : flight.onError(error)),
			// Why a prefix: the build's Flight render made its own `useId()` values, and the document holds both.
			identifierPrefix: "h",
		}),
	});
	// Why: the routes' `headers` apply, as to each PPR shell. A `dynamic` loader sets none.
	markRendered(scope.getStore());
	return new Response(body, { headers: { ...htmlHeaders, "x-ebi": "ppr" } });
}

/**
 * The places of the `dynamic` segments of a request that takes the other segments from the build,
 * or `undefined`. Why the keys: the build rendered the other segments for its own URL, so a request
 * with other params or another query, which a search check reads, renders each segment.
 */
function builtHoles(
	shell: PprManifest[string] | undefined,
	matches: readonly Match[],
): readonly number[] | undefined {
	const built = shell?.built;
	if (built?.holes == null || built.keys?.length !== matches.length) {
		return undefined;
	}
	const { holes, keys } = built;
	return matches.every((match, index) => holes.includes(index) || match.key === keys[index])
		? holes
		: undefined;
}

/**
 * The PPR shell of a request: the prerendered shell goes out at once; the request renders only the
 * holes. Why `Object.hasOwn`: a route id can be the name of an `Object.prototype` member, such as
 * `constructor`, and a read of that name from the manifest gives the member, not a shell.
 */
function shellFor(request: Request, url: URL, leaf: Match): PprManifest[string] | undefined {
	return request.method === "GET" &&
		!url.searchParams.has("__noppr") &&
		Object.hasOwn(pprManifest, leaf.route.id)
		? pprManifest[leaf.route.id]
		: undefined;
}

/**
 * Whether a full render can resume the build's shell. Why not with `dynamic` routes: the shell holds
 * their fallbacks, and the static segments it holds can differ from the request's.
 */
function stitchable(
	shell: PprManifest[string] | undefined,
): shell is NonNullable<PprManifest[string]> {
	return shell != null && shell.built?.holes == null;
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
	// Why: the HTML of the shell holds these tags of the build in their places, and a crawler reads
	// the HTML, not the tags that the browser sets after hydration.
	if (metaText(payload, "placed", shell.keyed) !== shell.placed) {
		return renderDocument(payload);
	}
	// The request's document tags, such as its title and its `robots` tag, for the head of the shell.
	const text = metaText(payload, "document");
	// Why: the browser gets each value from the Flight data, which can give an object another text
	// than the object has here. A new render reads the Flight data too.
	if (text == null) {
		return renderDocument(payload);
	}
	const html = await ssr();
	const sameTags = shell.tags != null && text === shell.tags.text;
	let tags = shell.tags?.html;
	// Why not for a shell with no head: the request's render then writes its tags with the document.
	if (shell.tags != null && !sameTags) {
		try {
			tags = html.tagsHtml(payload.segments);
		} catch {
			// Why: React refuses the tag, such as one with text as its `style`. A new render throws the
			// same error where the route's `ErrorBoundary` gets it.
			return renderDocument(payload);
		}
	}
	// Why a copy for each request: React writes to the state while it resumes.
	const postponed = cloneJson(shell.postponed);
	const page = builtPage({ shell, payload, sameTags });
	const report = htmlErrorReporter();
	if (page == null || shell.built == null) {
		const flight = renderToReadableStream(payload, flightOptions());
		const resumed = html.resumeHtml(flight, { postponed, nonce, onServerError: report });
		// Why: React can reject the resume before it calls `onError`, and the body then ends after
		// the shell.
		resumed.catch(report);
		markRendered(scope.getStore());
		return new Response(html.stitch(shell, resumed, { nonce, tags }), {
			headers: { ...htmlHeaders, "x-ebi": "ppr" },
		});
	}
	const body = html.resumeBuilt({
		shell,
		postponed,
		nonce,
		tags,
		onServerError: report,
		built: shell.built,
		page,
		queries: payload.queries == null ? null : queryData(payload.queries),
	});
	markRendered(scope.getStore());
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
async function renderDocument(
	payload: Payload,
	retry?: { held: unknown[]; decided: boolean },
): Promise<Response> {
	const html = await ssr();
	const store = scope.getStore();
	const failed = payload.segments.find((segment) => segment.error != null)?.error;
	// Why a flag apart from `thrown`: a component can throw `undefined` or `null`.
	let threw = false;
	let thrown: unknown;
	let thrownAt: number | undefined;
	// Why held until the outcome is known: an error before the first byte can end in a rethrow, and
	// the host reports that one itself. Why one record for the retry too: its boundary can throw an
	// error that the first render held.
	const report = htmlErrorReporter();
	const outcome = retry ?? { held: [], decided: false };
	const { held } = outcome;
	// Why a rest parameter: an error can be `undefined`, so `release()` must not except it.
	const release = (...except: unknown[]): void => {
		outcome.decided = true;
		for (const error of held.filter((candidate) => !except.includes(candidate))) {
			report(error);
		}
	};
	try {
		const page = dataPage(payload);
		const options = {
			allReady: waitsForAll(store?.request),
			nonce: store?.nonce,
			onServerError: (error: unknown) => {
				if (outcome.decided) {
					report(error);
				} else {
					held.push(error);
				}
			},
			onRenderError: (error: unknown, depth: number | undefined) => {
				if (!threw) {
					threw = true;
					thrown = error;
					thrownAt = depth;
				}
			},
		};
		const stream =
			page == null
				? await html.renderHtml(renderToReadableStream(payload, flightOptions()), options)
				: await html.renderData(page, {
						...options,
						queries: payload.queries == null ? null : queryData(payload.queries),
					});
		if (!threw) {
			release();
			markRendered(store);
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
		release(thrown);
		throw thrown;
	}
	// A component threw while it rendered. The server renderer has no error boundaries, so the page
	// renders again with the error on the segment that threw, and its nearest boundary in its place.
	const error = routeErrorOf(thrown, { dev: import.meta.env.DEV });
	const depth = thrownAt ?? payload.segments.length - 1;
	const segment = payload.segments[depth];
	if (segment == null) {
		release(thrown);
		throw thrown;
	}
	// Why: the routes' `headers` then stop at the boundary that renders this error.
	store?.routeHeaders?.failed.add(segment.id);
	// Why the queries of the routes above only: the segment and each route under it do not render.
	// A route above keeps the data that its query gave, and the query does not run again.
	const above = new Set(payload.segments.slice(0, depth).map((item) => item.id));
	return renderDocument(
		{
			...payload,
			segments: payload.segments.with(depth, { ...segment, element: null, error }),
			queries: payload.queries?.filter((item) => above.has(item.id)) ?? null,
		},
		outcome,
	);
}

/**
 * The `DataPage` of a document whose payload JSON holds, or `undefined`. Why: such a document needs
 * no Flight render, which the HTML render then decodes again. A segment with an element, a
 * boundary, a handle, or a `dynamic` value holds a React element or a reference, so only a page of
 * client routes gets one. Why the keys with `undefined` drop: JSON does not hold them, and a read
 * of a missing key gives the same value.
 */
function dataPage(payload: Payload): DataPage | undefined {
	const { segments, leaf, url, segmentDirectory: directory, queries, ...rest } = payload;
	if (Object.keys(rest).length > 0) {
		return undefined;
	}
	const page: DataPage = { leaf, url, segmentDirectory: directory, segments: [] };
	for (const segment of segments) {
		// Why `!= null`: the router reads each of these with `== null`, so a `null` is no value.
		const { element, boundary, handle: routeHandle, dynamic, ...data } = segment;
		if (element != null || boundary != null || routeHandle != null || dynamic != null) {
			return undefined;
		}
		page.segments.push(
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the keys are of `data`.
			Object.fromEntries(
				// oxlint-disable-next-line ebi/prefer-null-check -- a loader can return `null`, which JSON holds.
				Object.entries(data).filter(([, value]) => value !== undefined),
			) as DataPage["segments"][number],
		);
	}
	// Why Flight for queries of more than one route: JSON sends them in one script when the last one
	// settles, and Flight sends each route's queries when they settle. So a layout's fast query
	// does not wait for the page's slow one.
	if (queries != null && queries.length > 1) {
		return undefined;
	}
	if (queries != null) {
		page.sent = [];
		page.queried = queries.map((item) => item.id);
	}
	return isJson(page, { exact: true }) ? page : undefined;
}

/** The id of the segment that stands in for a page when no route matches the URL. */
const NOT_FOUND_ID = "ebi:not-found";

/** The document for a URL that matches no route: the outer layout, with a 404 in place of its page. */
async function notFoundPayload({ url, request }: { url: URL; request: Request }): Promise<Payload> {
	const outer = routes.find((candidate) => candidate.children != null && candidate.path == null);
	const match = outer == null ? undefined : { route: outer, params: {}, key: outer.id };
	// Why: the 404 page gets the outer layout's `headers`, such as its font preload.
	collectRouteHeaders(match == null ? [] : [match]);
	const layoutSegment = match == null ? [] : [await renderSegment({ match, url, request })];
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

/**
 * `context.nonce` is the CSP nonce of the document, from the host, such as app-server's request
 * context. `context.onError` gets each server error that ebi catches and does not throw.
 */
async function handler(
	request: Request,
	context: { nonce?: string | undefined; onError?: ((error: unknown) => void) | undefined } = {},
): Promise<Response> {
	const url = new URL(request.url);
	const { nonce } = context;
	// Why: the nonce goes into HTML attributes as it is.
	if (nonce != null && !/^[\w+/-]+={0,2}$/u.test(nonce)) {
		throw new EbiError({ code: "EBI_CSP_NONCE" });
	}
	const collected = { headers: new Headers() };
	// Why the maps here: `renderInOrder` copies the scope for each segment, and each copy must share them.
	const store: Scope = {
		request,
		nonce,
		onError: context.onError,
		response: collected,
		reported: new Map(),
		failedRoutes: new Map(),
	};
	try {
		if (tableError != null) {
			throw tableError;
		}
		const response = await scope.run(store, async () => {
			try {
				return await handle(request, url, nonce);
			} catch (error) {
				// Why here: a loader can throw a `Response` on each path, a document, a navigation, or the
				// segment after an action, and each one answers one visitor.
				if (!(error instanceof Response)) {
					throw error;
				}
				const redirect =
					request.headers.get("x-ebi") === "action" ? redirectPayload(error, request) : null;
				return redirect ?? privateResponse(error);
			}
		});
		const answer = await withRouteHeaders(withResponseInit(response, collected), store);
		return url.pathname.endsWith(`/${PAYLOAD_SEGMENT}`) ? withPagePath(answer, url) : answer;
	} catch (error) {
		if (!import.meta.env.DEV) {
			// Why only to the hook: the host logs the error that it gets.
			if (handleError != null) {
				reportServerError(error, routeOf(error, store), { ...store, onError: undefined });
			}
			throw error;
		}
		// Why the host gets it only here: in production the error goes to the host, which reports it.
		reportServerError(error, routeOf(error, store), store);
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

/**
 * Runs a Flight prerender. A render that reaches `dynamic()` is cut off once the rest settles: a
 * partial prelude. `value` is what `render` returned.
 */
async function prerenderPayload<Value>({
	render,
	request,
	nonce,
}: {
	render: () => Promise<Value>;
	request: Request;
	nonce: string;
}): Promise<{
	bytes: Uint8Array<ArrayBuffer>;
	partial: boolean;
	/** A server component read `nonce()`, so the data holds the placeholder. */
	nonceRead: boolean;
	/** The app read `isPrerendering()`, so the data can be for the build only. */
	prerenderingRead: boolean;
	/** A `dynamic` route left a hole, which each request renders. `partial` does not count it. */
	holes: boolean;
	value: Value;
}> {
	const controller = new AbortController();
	let quiet: ReturnType<typeof setTimeout> | undefined;
	const prerender = {
		dynamicReached: false,
		nonceRead: false,
		prerenderingRead: false,
		holeReached: false,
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
	let result: { value: Value; flight: Awaited<ReturnType<typeof prerenderFlight>> };
	try {
		result = await scope.run({ request, prerender }, async () => {
			const value = await render();
			const flight = await prerenderFlight(value, {
				signal: controller.signal,
				onError: (error: unknown) => {
					if (error instanceof EbiError) {
						failure ??= error;
					} else if (!controller.signal.aborted) {
						// oxlint-disable-next-line no-console -- a build-time render error; Vite shows the console output.
						console.error(error);
					}
				},
			});
			return { value, flight };
		});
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
	const bytes = new Uint8Array(await new Response(result.flight.prelude).arrayBuffer());
	return {
		bytes,
		partial: prerender.dynamicReached,
		nonceRead: prerender.nonceRead,
		prerenderingRead: prerender.prerenderingRead,
		holes: prerender.holeReached,
		value: result.value,
	};
}

/** One file the build writes into the client output, with a line for the build log. */
export type BuildFile = { path: string; data: Uint8Array | string; log: string };

/**
 * The file of each prerendered resource route with no params. `check` runs on each file before the
 * next loader, so the first bad file stops the build with its own error.
 */
async function resourceFiles(
	origin: string,
	noindex: ReadonlySet<string>,
	check: (data: Uint8Array | string, route: RouteDef) => void,
): Promise<BuildFile[]> {
	const out: BuildFile[] = [];
	for (const path of staticPaths(routes)) {
		const leaf = findMatches(path)?.at(-1);
		if (leaf?.route.kind === "resource") {
			const url = new URL(path, origin);
			const file = await prerenderRoute.run(leaf.route.id, async () =>
				resourceFile({ path, url, request: new Request(url), leaf, noindex }),
			);
			check(file.data, leaf.route);
			out.push(file);
		}
	}
	return out;
}

/** The GET body of a prerendered resource, at its own path. A status other than 200 fails the build. */
async function resourceFile({
	path,
	url,
	request,
	leaf,
	noindex,
}: {
	path: string;
	url: URL;
	request: Request;
	leaf: Match;
	noindex: ReadonlySet<string>;
}): Promise<BuildFile> {
	const response = await scope.run(
		// Why no nonce: a resource file is not a document, so it has no inline script to trust.
		{ request, prerender: { dynamicReached: false, nonce: "", onDynamic: () => {}, noindex } },
		async () => resourceResponse(request, url, leaf),
	);
	// Why a boolean: the type guard of `isRedirect` would narrow `response` to `never` below.
	const redirected: boolean = isRedirect(response);
	if (redirected) {
		throw new EbiError({
			code: "EBI_PRERENDER_ROUTE_ERROR",
			detail: `resource \`${leaf.route.id}\` redirected to \`${redirectTarget(response)}\` at build time`,
		});
	}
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
 * Whether each request renders a prerendered page, with no shell and no static file. Why for a shell
 * of one URL: the manifest has one shell for each route, and this one holds the params of one URL;
 * the route can get a shell of its own later. Why for a `dynamic` route with no shell: no outlet
 * renders it, but it still runs for each request, such as for its redirect. Why `null` in the
 * manifest then: `prerenderedPaths` does not list the page.
 */
function rendersPerRequest({
	postponed,
	oneUrl,
	flight,
	isParam,
}: {
	postponed: unknown;
	oneUrl: boolean;
	flight: { holes: boolean };
	isParam: boolean;
}): boolean {
	return postponed == null ? flight.holes && !isParam : oneUrl;
}

/** Whether a prerender left a hole: a `dynamic()` call or a `dynamic` route. */
function hasOpenHoles(flight: { partial: boolean; holes: boolean }): boolean {
	return flight.partial || flight.holes;
}

/**
 * Whether a request can take its layouts from a document of the build (see `builtPage`). Why only a
 * client page: the request then makes one segment, with no element and no render. Why `partial`
 * shows a hole of a layout: a client page renders nothing here, and the queries are not in this
 * render. Why not after a read of `isPrerendering()`: the app can render other output for a request
 * than for the build, such as a value that a layout gives to its `Outlet`.
 */
function isReusable(
	leaf: Match,
	flight: {
		partial: boolean;
		nonceRead: boolean;
		prerenderingRead: boolean;
		holes: boolean;
		value: Payload;
	},
): boolean {
	// A page with `dynamic` routes: a request renders only those, so the rest is the build's, also
	// a server page and a layout with loader data. `partial` is a `dynamic()` hole of another route.
	if (flight.holes) {
		return !flight.partial && !flight.nonceRead && !flight.prerenderingRead;
	}
	return (
		leaf.route.client != null &&
		!flight.partial &&
		!flight.nonceRead &&
		!flight.prerenderingRead &&
		!layoutData(flight.value).includes("d")
	);
}

/**
 * The shell of a page with holes. `null`, with a notice, when the shell has no HTML, and when a
 * request cannot tell whether the tags in its segments are the tags in the shell (see `metaText`).
 */
function shellOf({
	path,
	prelude,
	postponed,
	placeholder,
	payload,
	built,
	tags,
}: {
	path: string;
	prelude: string;
	postponed: PostponedState;
	placeholder: string;
	payload: Payload;
	/** The build's document, when a request can take its layouts from it. */
	built: { flight: string; script: string; at: number } | undefined;
	/** Where the document tags go in `prelude`, and the HTML of the build's tags. */
	tags: { at: number; html: string } | undefined;
}): PprManifest[string] {
	if (prelude === "") {
		// Why no shell: with no HTML before its first hole, a resume renders the whole document, and
		// an error at its root ends the response after a 200. A render gives the error its status.
		// oxlint-disable-next-line no-console -- a build-time notice; Vite shows the console output.
		console.warn(
			`[ebi] ${path}: no Suspense boundary is above the first hole of the page, so each request renders the page (no PPR).`,
		);
		return null;
	}
	const holes = payload.segments.flatMap((segment, index) =>
		segment.dynamic == null ? [] : [index],
	);
	const keyed = placedKeyed(payload);
	const placed = metaText(payload, "placed", keyed);
	if (placed == null) {
		// oxlint-disable-next-line no-console -- a build-time notice; Vite shows the console output.
		console.warn(
			`[ebi] ${path}: a stylesheet link or an \`itemProp\` tag of \`meta\` has a value that is not a string, a number, or a boolean, so each request renders the page (no PPR).`,
		);
		return null;
	}
	const shell = {
		prelude,
		postponed,
		placeholder,
		placed,
		...(keyed && { keyed }),
		...(tags != null && { tags: { ...tags, text: metaText(payload, "document") } }),
	};
	// Why the script is not in the checked prelude: the text holds the URL of the build's page, which
	// the browser drops with that page's segment.
	return built == null
		? shell
		: {
				...shell,
				prelude: prelude.slice(0, built.at) + built.script + prelude.slice(built.at),
				built: {
					flight: built.flight,
					data: layoutData(payload),
					at: built.at + built.script.length,
					// Why not after an error, such as a failed search check: the request would replace the
					// error with the page.
					...(holes.length > 0 &&
						payload.segments.every((segment) => segment.error == null) && {
							holes,
							keys: payload.segments.map((segment) => segment.key),
						}),
				},
			};
}

/**
 * Called by the Vite plugin after the build. Writes:
 * - a static HTML file for each fully static page (CDN),
 * - one `.rsc` file per server segment, prefixed `F` (full) or `P` (partial, holes still open),
 * - the PPR manifest: the HTML prelude and postponed state of each page with holes.
 *
 * `prefetch` is whether a route declares one, so the plugin can check that Query is on.
 * `dotenvKeys` are the names that came from the app's `.env` files: `envReads` lists those that each
 * route read while it prerendered, since its output keeps the build's value.
 */
export async function build({ dotenvKeys = [] }: { dotenvKeys?: readonly string[] } = {}): Promise<
	Awaited<ReturnType<typeof prerenderPages>> & { envReads: Record<string, string[]> }
> {
	const watched = new Set(dotenvKeys);
	const reads = new Map<string, Set<string>>();
	const note = (key: string | symbol): void => {
		const routeId = prerenderRoute.getStore();
		if (typeof key === "string" && routeId != null && watched.has(key)) {
			reads.set(routeId, (reads.get(routeId) ?? new Set()).add(key));
		}
	};
	const env = process.env;
	// Why a proxy for the build only: an app reads `process.env` directly, and a request at run time
	// must not pay for it.
	process.env = new Proxy(env, {
		get: (target, key) => {
			note(key);
			const value: unknown = Reflect.get(target, key);
			return value;
		},
		has: (target, key) => {
			note(key);
			return Reflect.has(target, key);
		},
		set: (target, key, value) => Reflect.set(target, key, value),
	});
	try {
		const result = await prerenderPages();
		const envReads = Object.fromEntries([...reads].map(([id, keys]) => [id, [...keys].toSorted()]));
		return { ...result, envReads };
	} finally {
		process.env = env;
	}
}

async function prerenderPages(): Promise<{
	files: BuildFile[];
	ppr: PprManifest;
	prefetch: boolean;
	/** A route of the table is `dynamic`. */
	dynamic: boolean;
	/** The routes' `headers` of each static page, by its URL path, for the host to serve with it. */
	headers: Record<string, Record<string, string>>;
}> {
	const files: BuildFile[] = [];
	const headers: Record<string, Record<string, string>> = {};
	/** Each prerendered page that came out with `noindex`, for `sitemap()`. */
	const noindex = new Set<string>();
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
	const readsNoindex = await checkServerModules();
	const html = await ssr();
	// Pages with no params, then one PPR shell per prerendered route with params, keyed by route id.
	// `sampleOf` is the route that a path with the marker stands for.
	const pages: { path: string; sampleOf?: RouteDef }[] = [
		...staticPaths(routes)
			.filter((path) => findMatches(path)?.at(-1)?.route.kind !== "resource")
			.map((path) => ({ path })),
		...samplePages(marker),
	];
	for (const { path, sampleOf } of pages) {
		const matches = findMatches(path);
		const leaf = matches?.at(-1);
		if (matches == null || leaf == null) {
			throw new EbiError({ code: "EBI_NOT_FOUND", detail: path });
		}
		// Why the leaf's name: a component, `meta`, or `headers` read counts for the page.
		await prerenderRoute.run(leaf.route.id, async () => {
			const url = new URL(path, origin);
			const request = new Request(url);
			const isParam = sampleOf != null;
			const oneUrl = isOneUrl(leaf, sampleOf);
			// Why random: raw HTML of the page, such as CMS content, must not hold the placeholder and so get
			// each request's nonce. The build makes it after the content exists.
			const placeholder = crypto.randomUUID();
			const flight = await prerenderPayload({
				render: async () =>
					documentPayload({ url, request, matches, leaf, prerendering: true, sample: isParam }),
				request,
				nonce: placeholder,
			});
			const page = await html.prerenderHtml({
				flight: flight.bytes,
				partial: hasOpenHoles(flight),
				queries: matches.flatMap(({ route }) => (route.prefetch == null ? [] : [route.id])),
				reusable: isReusable(leaf, flight),
				placeholder,
			});
			if (
				readsNoindex &&
				!isParam &&
				(await pageNoindex({
					payload: flight.value,
					matches,
					request,
					partial: page?.postponed != null,
				}))
			) {
				noindex.add(path);
			}
			if (page == null) {
				ppr[leaf.route.id] = null;
				// oxlint-disable-next-line no-console -- a build-time notice; Vite shows the console output.
				console.warn(
					`[ebi] ${path}: React wrote a reveal script into the shell, so each request renders the page (no PPR).`,
				);
			} else if (rendersPerRequest({ postponed: page.postponed, oneUrl, flight, isParam })) {
				ppr[leaf.route.id] = null;
			} else if (page.postponed != null) {
				checkStatic(page.prelude, leaf.route);
				ppr[leaf.route.id] = shellOf({
					path,
					prelude: page.prelude,
					postponed: page.postponed,
					placeholder,
					payload: flight.value,
					built: page.built,
					tags: page.tags,
				});
			} else if (!isParam) {
				// Why the Flight data too: the page holds it for hydration, and a chunk with bytes that are not
				// UTF-8 is base64 there.
				checkStatic(flight.bytes, leaf.route);
				checkStatic(page.prelude, leaf.route);
				const own = await staticHeaders(path, matches, request);
				Object.assign(headers, own);
				if (
					readsNoindex &&
					Object.values(own).some((record) => isNoindex(record["x-robots-tag"]))
				) {
					noindex.add(path);
				}
				files.push({
					path: path === "/" ? "/index.html" : `${path}/index.html`,
					data: page.prelude,
					log: `static html ${path}`,
				});
			}
			// Segment files for client navigation from a CDN. Client routes need none.
			// A `dynamic` segment renders for each request, so it gets no file.
			const segments = matches.filter(
				(match) =>
					match.route.client == null &&
					match.route.dynamic !== true &&
					!segmentsDone.has(match.key) &&
					!(isParam && match === leaf),
			);
			for (const match of segments) {
				segmentsDone.add(match.key);
				const out = await prerenderRoute.run(match.route.id, async () =>
					prerenderPayload({
						render: async () => renderSegment({ match, url, request }),
						request,
						nonce: placeholder,
					}),
				);
				checkStatic(out.bytes, match.route);
				const data = new Uint8Array(out.bytes.length + 1);
				data[0] = hasOpenHoles(out) ? SEGMENT_PARTIAL : SEGMENT_FULL;
				data.set(out.bytes, 1);
				files.push({
					path: segmentFile(match.key, { directory: segmentDirectory }),
					data,
					log: `segment ${match.key}${out.partial ? " (partial)" : ""} ${data.length} B`,
				});
			}
		});
	}
	// Why the loaders after the pages: `sitemap()` leaves out each page that came out with `noindex`.
	// Why their files first: the host writes the list in order, so a page's file wins over a
	// resource at the same file, such as `/clash/index.html`, as before.
	const resources = await resourceFiles(origin, noindex, checkStatic);
	return {
		files: [...resources, ...files],
		ppr,
		prefetch: [...walkRoutes(routes)].some((route) => route.prefetch != null),
		dynamic: [...walkRoutes(routes)].some((route) => route.dynamic === true),
		headers,
	};
}

if (import.meta.hot) {
	import.meta.hot.accept();
}
