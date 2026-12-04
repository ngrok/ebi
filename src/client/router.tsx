"use client";
// The client router: segment owners, intent prefetch, TanStack Query seeding, and form submits.
// It also renders on the server (ssr environment) for the first HTML.
// Why a virtual module: it is TanStack Query when the app uses it, and a stub with no query-core when not.
import { QueryClient, QueryClientProvider } from "virtual:ebi/query";
import {
	Activity,
	createContext,
	startTransition,
	use,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import type { ComponentProps, ComponentType, Dispatch, ReactNode, SetStateAction } from "react";
import routes, { segmentDirectory } from "virtual:ebi/routes";

import { EbiError } from "../core/errors.js";
import { routeSearch, searchRecord } from "../core/href.js";
import type { PathParams, RoutePath, SearchOutput } from "../core/href.js";
import { compileRoutes, SEGMENT_PARTIAL, segmentFile, walkRoutes } from "../core/routes.js";
import { errorPlan, RenderBoundary, RenderDefault, RouteErrorBoundary } from "./route-error.js";
import type { ErrorPlan } from "./route-error.js";
import type {
	Match,
	NavPayload,
	Params,
	Payload,
	QueryEntry,
	QueryOptionsLike,
	RouteDef,
	Segment,
} from "../core/routes.js";

function indexRoutes(): Map<string, RouteDef> {
	return new Map([...walkRoutes(routes)].map((candidate) => [candidate.id, candidate]));
}
// Why `let`: in development, an edit to the routes file swaps the table, and the router indexes and compiles it again.
let routesById = indexRoutes();
let findMatches = compileRoutes(routes);
const isBrowser = typeof document !== "undefined";
function ignore(): null {
	return null;
}

// ---------- decoding (set by the browser entry) ----------

/** Turns Flight bytes into React nodes. The browser entry sets it, so the ssr build loads no Flight client. */
export type Decoder = {
	fetchPayload: (response: Promise<Response>) => Promise<NavPayload>;
	readSegment: (stream: ReadableStream<Uint8Array>) => Promise<Segment>;
};
let decoder: Decoder;
export function setDecoder(next: Decoder): void {
	decoder = next;
}

/**
 * The server sent no payload, such as the 401 of auth middleware or a redirect. A document load gets
 * the answer that the server gives a browser, such as its login page.
 */
class NoPayloadError extends Error {
	public readonly status: number;

	public constructor(status: number) {
		super(`ebi: expected an RSC payload, got status ${status}`);
		this.name = "NoPayloadError";
		this.status = status;
	}
}

/** The payload of a navigation or action request. */
async function fetchPayload(url: string | URL, init: RequestInit): Promise<NavPayload> {
	// Why `manual`: fetch must not follow a redirect to a login page, maybe on another origin. The
	// opaque answer (status 0) causes a document load, which follows it. Why `no-store`: the HTTP cache
	// must not keep such a redirect for the next request.
	const response = await fetch(url, { ...init, redirect: "manual", cache: "no-store" });
	const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
	// Why the 401 first: the status says that the session ended, whatever the body is.
	if (response.status === 401 || type !== "text/x-component") {
		void response.body?.cancel();
		throw new NoPayloadError(response.status);
	}
	return decoder.fetchPayload(Promise.resolve(response));
}

// ---------- route modules ----------

type ClientModule = {
	default: ComponentType<{ params: Params }>;
	ErrorBoundary?: ComponentType;
	handle?: unknown;
};
/** A promise with the fields React reads, so `use()` of a settled promise does not suspend. */
type ReadablePromise<T> = Promise<T> & {
	status?: "fulfilled" | "rejected";
	value?: T;
	reason?: unknown;
};
const clientModules = new Map<string, Promise<ClientModule>>();

// oxlint-disable-next-line typescript/promise-function-async -- `use()` needs the same promise on each call, and an async function would wrap it in a new one.
function loadClient(id: string): Promise<ClientModule> {
	const cached = clientModules.get(id);
	if (cached != null) {
		return cached;
	}
	const importModule = routesById.get(id)?.client;
	if (typeof importModule !== "function") {
		throw new EbiError({ code: "EBI_CLIENT_MODULE_MISSING", detail: `route \`${id}\`` });
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `import()` in the route table loses the module type; the default export is the page component.
	const loaded: ReadablePromise<ClientModule> = importModule() as Promise<ClientModule>;
	void loaded.then(
		(module) => {
			loaded.status = "fulfilled";
			loaded.value = module;
			return module;
		},
		(error: unknown) => {
			loaded.status = "rejected";
			loaded.reason = error;
			return null;
		},
	);
	clientModules.set(id, loaded);
	return loaded;
}

const RouterContext = createContext<RouterApi | null>(null);

/** A client route: its code runs in the browser, so navigating to it needs no server payload. */
export function ClientRoute({ id, params }: { id: string; params: Params }): ReactNode {
	const module = use(loadClient(id));
	const resetKey = useContext(RouterContext)?.url.href ?? "";
	const page = <module.default params={params} />;
	return module.ErrorBoundary == null ? (
		page
	) : (
		<RouteErrorBoundary fallback={module.ErrorBoundary} resetKey={resetKey}>
			{page}
		</RouteErrorBoundary>
	);
}

// ---------- route data ----------

const DataContext = createContext<{ id?: string; loaderData?: unknown; actionData?: unknown }>({});

export function RouteData({
	id,
	loaderData,
	actionData,
	children,
}: {
	id: string;
	loaderData: unknown;
	actionData: unknown;
	children: ReactNode;
}): ReactNode {
	return <DataContext value={{ id, loaderData, actionData }}>{children}</DataContext>;
}

/** The data from the route's loader. The caller names its type: the payload carries none. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the type of its own loader's data.
export function useLoaderData<T = unknown>(): T {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type comes from the route's own loader, which the Flight payload cannot carry.
	return useContext(DataContext).loaderData as T;
}

/** The data from the route's action after a submit, or `undefined`. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the type of its own action's data.
export function useActionData<T = unknown>(): T | undefined {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type comes from the route's own action, which the Flight payload cannot carry.
	return useContext(DataContext).actionData as T | undefined;
}

// ---------- segment owners ----------
//
// Why no cache: each segment has one owner. The page on screen keeps its layouts, each history entry
// keeps the page it left, and a prefetch hands its page to the click that follows it. A prerendered
// segment file is immutable, so the browser's HTTP cache is the only cache for it.

/** The segments on screen. A navigation reuses their layouts by key. */
let shown: Segment[] = [];

/** The page that each history entry left, by entry. Back and forward show it with no request. */
const keptPages = new Map<number, Segment[]>();
/** Why a cap: it bounds memory in a long session, as the browser bounds its back-forward cache. */
const ENTRIES_MAX = 20;
/** The history entry on screen. */
let currentEntry = 0;
/** The id of the next history entry. Why the clock: an entry from an earlier document load must not match. */
let nextEntry = Date.now();

/** A page that `fetchView` loaded: its segments, and the keys of shells whose holes need a fetch. */
/** A loader's redirect. `document`: load the target as a document, as `redirectDocument` asks. */
type Redirect = { to: string; document: boolean };

type Loaded = Segment[] | Redirect;

/**
 * Segments from a partial (PPR) static file whose holes are still pending. Why a set on the segment:
 * a page that the visitor leaves before its fill lands keeps its shells, and back fills them.
 */
const shells = new WeakSet<Segment>();

/**
 * The page that the last intent asked to render hidden, so its click only shows it. Why only intent:
 * a hidden render costs as much as the page's own render, and a `useSuspenseQuery` in it starts its fetch.
 */
let hiddenPath: string | null = null;
/** The router's hook that renders a prefetched page hidden. `null` drops the hidden page. */
let renderHidden: ((path: string | null, segments?: Segment[]) => void) | undefined;
/** True once each server-rendered element has hydrated. It stays true: later content renders on the client. */
let hydrated = false;
/** The comment that starts a server-rendered Suspense or Activity boundary, in each state. */
const BOUNDARY_STARTS = new Set(["$", "$?", "$!", "&"]);

/**
 * True when no Suspense boundary on the page waits to hydrate. Why: an urgent update that changes a
 * context above a dehydrated boundary makes React drop its server HTML and render it again, and an
 * input in it loses its value. React puts its fiber key on each element that it hydrates, so the
 * check reads the first element in each boundary. Why only boundaries: an element that a browser
 * extension adds must not turn off the instant path. It fails safe: with no key, the click keeps
 * its transition.
 */
function isHydrated(): boolean {
	if (hydrated) {
		return true;
	}
	const fiberKey = Object.keys(document.body).find((key) => key.startsWith("__reactFiber$"));
	if (fiberKey == null) {
		return false;
	}
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
	for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
		if (BOUNDARY_STARTS.has(node.nodeValue ?? "")) {
			let next = node.nextSibling;
			while (next != null && !(next instanceof Element)) {
				next = next.nextSibling;
			}
			if (next != null && !(fiberKey in next)) {
				return false;
			}
		}
	}
	hydrated = true;
	return true;
}

/** The page that the router renders hidden, and the token that its commit puts in the DOM. */
let hiddenView: { path: string; segments: Segment[]; token: string } | null = null;
let hiddenTokens = 0;

/**
 * The hidden page, when a navigation can show it in the click's own task: React committed all of it
 * (its token is in the DOM), and it has the same segments. Why the token: a hidden render that
 * suspends, such as on a lazy child or a query, commits nothing, and a render that waits for a
 * server boundary to hydrate does not commit either. Then the navigation keeps its transition.
 */
function readyHidden(next: readonly Segment[]): Segment[] | undefined {
	const view = hiddenView;
	if (
		view == null ||
		!isHydrated() ||
		view.segments.length !== next.length ||
		view.segments.some((segment, index) => segment.key !== next[index]?.key) ||
		document.querySelector(`template[data-ebi-hidden="${view.token}"]`) == null
	) {
		return undefined;
	}
	return view.segments;
}

/** The one prefetched page. A new intent replaces it, a click takes it, and it expires. */
let handoff: {
	path: string;
	work: Promise<Loaded | undefined>;
	abort: AbortController;
	done?: Loaded | undefined;
	timer: ReturnType<typeof setTimeout>;
} | null = null;
/**
 * Why: a hover that a click follows minutes later must not show the data of that hover. The limit
 * bounds how stale the one prefetched page can be.
 */
const HANDOFF_MS = 30_000;

/**
 * Ends the one prefetch, and drops its hidden page unless a click shows that page. Why the path of
 * the hidden page too: an intent on the page on screen changes `hiddenPath` but starts no prefetch.
 */
function dropHandoff(keepHidden = false): void {
	if (
		!keepHidden &&
		handoff != null &&
		(hiddenPath === handoff.path || hiddenView?.path === handoff.path)
	) {
		hiddenPath = null;
		renderHidden?.(null);
	}
	handoff?.abort.abort();
	clearTimeout(handoff?.timer);
	handoff = null;
}

/**
 * The request of the navigation that waits for one. Why: a newer navigation aborts it, so a click
 * that the visitor replaced does not use the network.
 */
let navigationAbort: AbortController | undefined;

/**
 * Ends the prefetch at a navigation. A prefetch of the same path goes to the navigation with its
 * request, so a new intent cannot abort the request that the navigation waits for.
 */
function takeHandoff(path: string): NonNullable<typeof handoff> | undefined {
	const held = handoff;
	if (held?.path !== path) {
		dropHandoff();
		return undefined;
	}
	clearTimeout(held.timer);
	handoff = null;
	return held;
}

/** The newest navigation. Only it commits, so a slow older navigation cannot render over a newer one. */
let latestNavigation = 0;
/** The URL of the pending navigation that adds a history entry, if any. A dev refresh goes there. */
let pendingHref: string | null = null;
/** The router started a document load, so this page is leaving. It then prefetches nothing. */
let leaving = false;

/**
 * A page that idle or a press started to load. Idle fills `files` and loads the route modules; a
 * press also starts `work`, the whole page. Each fetch uses `abort`.
 */
type Ahead = {
	abort: AbortController;
	files: Map<string, Promise<Segment | null>>;
	work?: Promise<Loaded | undefined>;
};
/** The pages that idle and a press started, by path. At most `AHEAD_MAX`; the oldest goes first. */
const ahead = new Map<string, Ahead>();
const AHEAD_MAX = 10;

/** Aborts and forgets each page in `ahead`. A navigation, an action, and an update call it. */
function dropAhead(): void {
	for (const held of ahead.values()) {
		held.abort.abort();
	}
	ahead.clear();
}

/**
 * Starts to load a page into `ahead`. Idle (`whole: false`) fetches only the route modules and the
 * static files, which are the same for each visitor. A press fetches the whole page, because a click
 * follows it in about 100 ms. The hover prefetch owns its own page, so this skips it.
 */
function startAhead(path: string, { whole }: { whole: boolean }): void {
	const matches = leaving || handoff?.path === path ? null : findMatches(path);
	const leaf = matches?.at(-1);
	if (matches == null || leaf == null || leaf.route.kind === "resource") {
		return;
	}
	let held = ahead.get(path);
	if (held == null) {
		const abort = new AbortController();
		const files = new Map<string, Promise<Segment | null>>();
		for (const match of matches) {
			if (match.route.client != null) {
				void loadClient(match.route.id).catch(ignore);
			} else if (hasFile(match, leaf) && reuse(match, leaf) == null) {
				files.set(match.key, fetchStatic(match.key, abort.signal, { idle: true }).catch(ignore));
			}
		}
		const oldest = ahead.size >= AHEAD_MAX ? ahead.keys().next().value : undefined;
		if (oldest != null) {
			ahead.get(oldest)?.abort.abort();
			ahead.delete(oldest);
		}
		held = { abort, files };
		ahead.set(path, held);
	}
	if (whole && held.work == null) {
		held.work = fetchView(path, held.abort.signal, held.files).catch(() => undefined);
	}
}

/** Ends a page that a press started and no click took. */
function dropPressed(path: string): void {
	const held = ahead.get(path);
	if (held?.work != null) {
		held.abort.abort();
		ahead.delete(path);
	}
}

/**
 * The page that a navigation waits for: the hover's prefetch, else the page in `ahead`, else a new
 * fetch. The navigation takes its own entry and aborts each other one.
 */
async function waitFor(path: string): Promise<Loaded | undefined> {
	const taken = takeHandoff(path);
	const held = taken == null ? ahead.get(path) : undefined;
	ahead.delete(path);
	dropAhead();
	navigationAbort = taken?.abort ?? held?.abort ?? new AbortController();
	return taken?.work ?? held?.work ?? fetchView(path, navigationAbort.signal, held?.files);
}

/** Loads a URL as a document, such as a login page, and ends the pending client navigation. */
function loadDocument(href: string): void {
	const target = new URL(href, location.href);
	// Why: a `javascript:` or `blob:` URL from a redirect would run in this page.
	if (target.protocol !== "https:" && target.protocol !== "http:") {
		throw new Error(`ebi: refused a navigation to a ${target.protocol} URL`);
	}
	// Why: with only a new fragment, the browser does not load the page.
	if (
		target.origin === location.origin &&
		target.pathname === location.pathname &&
		target.search === location.search
	) {
		target.hash = "";
	}
	// Why: an older navigation must not replace this document load, or keep its request open.
	latestNavigation += 1;
	navigationAbort?.abort();
	pendingHref = null;
	// Why: the page stays until the next one answers, and an intent timer, such as from the click's
	// focus, must not fetch again in that time.
	leaving = true;
	location.assign(target.href);
}

/**
 * The route chain of a URL that the router renders. Else the browser loads the URL as a document,
 * and the result is `undefined`.
 */
function routerMatches(
	target: URL,
	{ replace }: { replace: boolean },
): readonly Match[] | undefined {
	// Another origin, such as the login page of a redirect: the router has no routes for it.
	// Why the scheme too: a `blob:` URL can have this origin, and `loadDocument` refuses it.
	if (target.origin !== location.origin || !target.protocol.startsWith("http")) {
		loadDocument(target.href);
		return undefined;
	}
	const matches = findMatches(target.pathname + target.search);
	// No route, or a resource route. Why no `loadDocument`: a download keeps the document, so the
	// navigation on its way must go on.
	if (matches == null || matches.at(-1)?.route.kind === "resource") {
		location[replace ? "replace" : "assign"](target.href);
		return undefined;
	}
	return matches;
}

/** Whether a path is a resource route, which answers the browser itself. */
function isResource(path: string): boolean {
	return findMatches(path)?.at(-1)?.route.kind === "resource";
}

/** Where and how a form submits: a submit button's `formaction` and `formmethod` win over the form's. */
function formTarget(
	form: HTMLFormElement,
	submitter: HTMLElement | null,
): { action: URL; method: string } {
	const button =
		submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement
			? submitter
			: null;
	// Why the properties: they resolve the URL against the document's base, as the browser does.
	return {
		action: new URL(button?.hasAttribute("formaction") === true ? button.formAction : form.action),
		method: (button?.formMethod || form.method).toLowerCase(),
	};
}
/** The number of dev updates so far. A response to a request from before the last update is dropped. */
let generation = 0;

async function fetchStatic(
	key: string,
	signal: AbortSignal | undefined,
	{ idle = false }: { idle?: boolean } = {},
): Promise<Segment | null> {
	// Why `manual`: a prefetch must not follow auth middleware's redirect to a login page. Why
	// `Purpose` at idle: a server and a check can tell a guess from a visit. A script cannot send
	// `Sec-Purpose`.
	const response = await fetch(segmentFile(key, { directory: segmentDirectory }), {
		redirect: "manual",
		signal: signal ?? null,
		...(idle ? { headers: { purpose: "prefetch" } } : {}),
	});
	if (!response.ok) {
		return null;
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	const partial = bytes[0] === SEGMENT_PARTIAL;
	// Why no close for a partial segment: its holes must stay pending, so each shows its fallback until
	// the dynamic payload replaces the segment. A closed stream would reject them as an error.
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes.subarray(1));
			if (!partial) {
				controller.close();
			}
		},
	});
	const segment = await decoder.readSegment(stream);
	if (partial) {
		shells.add(segment);
	}
	return segment;
}

/** Fetches segments in one request. Returns the segments, or a redirect. */
async function fetchDynamic(
	path: string,
	keys: readonly string[],
	signal?: AbortSignal,
): Promise<Loaded> {
	const query = keys.map((key) => encodeURIComponent(key)).join(",");
	const url = `/_ebi/rsc?path=${encodeURIComponent(path)}&keys=${query}`;
	const sentAt = generation;
	const payload = await fetchPayload(url, {
		headers: { accept: "text/x-component" },
		signal: signal ?? null,
	});
	// Why no document load here: a prefetch gets the redirect too, and only a click follows it.
	if (payload.redirect != null) {
		return { to: payload.redirect, document: payload.reload === true };
	}
	// The old code's output: it must not replace the output of a request after the update.
	if (sentAt !== generation) {
		return new Promise<never>(() => {
			// The refresh after the update renders the page.
		});
	}
	return payload.segments;
}

/** A client route's segment: the browser renders it from its module, with no payload. */
function clientSegment(match: Match): Segment {
	return {
		id: match.route.id,
		key: match.key,
		element: <ClientRoute id={match.route.id} params={match.params} />,
	};
}

/**
 * A segment that needs no fetch: a client route's segment, or a layout on screen. Why only layouts:
 * a server page's data can change, so a navigation fetches it.
 */
function reuse(match: Match, leaf: Match | undefined): Segment | undefined {
	if (match.route.client != null) {
		return clientSegment(match);
	}
	return match === leaf
		? undefined
		: shown.find((segment) => segment.key === match.key && segment.error == null);
}

/** The page for a path when it needs no fetch, else `undefined`. */
function viewNow(matches: readonly Match[]): Segment[] | undefined {
	const segments = matches.map((match) => reuse(match, matches.at(-1)));
	return segments.every((segment) => segment != null) ? segments : undefined;
}

/**
 * Loads the page for a path: the layouts on screen, a static file for each prerendered segment, and
 * one request for the rest. Starts the page's client modules too.
 */
/** A prerendered page's layouts have static files; so does the page itself when it has no params. */
function hasFile(match: Match, leaf: Match): boolean {
	return (
		leaf.route.prerender === true &&
		(match !== leaf || (Object.keys(leaf.params).length === 0 && !match.key.includes("?")))
	);
}

async function fetchView(
	path: string,
	signal?: AbortSignal,
	files?: ReadonlyMap<string, Promise<Segment | null>>,
): Promise<Loaded | undefined> {
	const matches = findMatches(path);
	const leaf = matches?.at(-1);
	// A resource has no segment, so a prefetch of it does nothing.
	if (matches == null || leaf == null || leaf.route.kind === "resource") {
		return undefined;
	}
	const modules: Promise<ClientModule>[] = [];
	const found = new Map<string, Segment>();
	const reads: Promise<null>[] = [];
	const dynamicKeys: string[] = [];
	for (const match of matches) {
		const reused = reuse(match, leaf);
		if (match.route.client != null) {
			modules.push(loadClient(match.route.id));
		}
		if (reused != null) {
			found.set(match.key, reused);
		} else if (hasFile(match, leaf)) {
			// Why the idle fetch first: it already holds or awaits the same file.
			reads.push(
				(files?.get(match.key) ?? fetchStatic(match.key, signal)).then((file) => {
					if (file == null) {
						dynamicKeys.push(match.key);
					} else {
						found.set(match.key, file);
					}
					return null;
				}),
			);
		} else {
			dynamicKeys.push(match.key);
		}
	}
	await Promise.all(reads);
	if (dynamicKeys.length > 0) {
		const fetched = await fetchDynamic(path, dynamicKeys, signal);
		if (!Array.isArray(fetched)) {
			return fetched;
		}
		for (const segment of fetched) {
			found.set(segment.key, segment);
		}
	}
	await Promise.all(modules);
	const segments = matches.map((match) => found.get(match.key));
	return segments.every((segment) => segment != null) ? segments : undefined;
}

/** Starts the one prefetch. A prefetch of the page that it already holds does nothing. */
function startHandoff(path: string): void {
	if (handoff?.path === path) {
		return;
	}
	dropHandoff();
	const abort = new AbortController();
	// Why take the page from `ahead`: idle may hold its files already. The hover then owns their fetches.
	const idle = ahead.get(path);
	ahead.delete(path);
	abort.signal.addEventListener(
		"abort",
		() => {
			idle?.abort.abort();
		},
		{ once: true },
	);
	const held: NonNullable<typeof handoff> = {
		path,
		abort,
		// A failed prefetch leaves the click to try again, so it ignores the error.
		work: idle?.work ?? fetchView(path, abort.signal, idle?.files).catch(() => undefined),
		// Why from the start: the limit is on the age of the data, and a fetch takes far less time.
		timer: setTimeout(dropHandoff, HANDOFF_MS),
	};
	void held.work.then((loaded) => {
		// Why drop a redirect or a failure, such as a 401: the session can change before the click, so
		// the click asks the server again. A click that already took the request still gets its answer.
		if (Array.isArray(loaded)) {
			held.done = loaded;
			if (handoff === held && hiddenPath === path) {
				renderHidden?.(path, loaded);
			}
		} else if (handoff === held) {
			dropHandoff();
		}
		return null;
	});
	handoff = held;
}

/** False after an action until the next navigation: the page on screen may show data from before it. */
let shownIsCurrent = true;

/**
 * Forgets each kept page and the prefetch after an action. Why: the action changed data that they
 * show, so back and a click must fetch again.
 */
function forgetPages(): void {
	keptPages.clear();
	hiddenPath = null;
	renderHidden?.(null);
	dropHandoff();
	dropAhead();
	shownIsCurrent = false;
}

/** Keeps the page on screen for its history entry. The oldest kept page goes past the cap. */
function keepShown(): void {
	keptPages.delete(currentEntry);
	keptPages.set(currentEntry, shown);
	// One page goes in per call, so one comes out.
	if (keptPages.size > ENTRIES_MAX) {
		keptPages.delete(keptPages.keys().next().value ?? 0);
	}
}

/**
 * Moves to the history entry of a committed navigation. Back and forward take the entry's kept page
 * out, since the page is on screen again.
 */
function moveEntry({ pop, replace, href }: { pop: boolean; replace: boolean; href: string }): void {
	if (replace) {
		history.replaceState({ ebi: currentEntry }, "", href);
		return;
	}
	// Why not a page with an error: back must try it again.
	if (shownIsCurrent && !shown.some((segment) => segment.error != null)) {
		keepShown();
	}
	shownIsCurrent = true;
	if (pop) {
		currentEntry = entryOf(history.state) ?? nextEntry++;
		keptPages.delete(currentEntry);
		return;
	}
	currentEntry = nextEntry++;
	history.pushState({ ebi: currentEntry }, "", href);
}

/**
 * The page for a navigation when it needs no wait: the history entry's kept page on back and
 * forward, the layouts on screen for a client route, or a prefetch that already settled.
 */
function viewWithNoWait({
	path,
	matches,
	pop,
}: {
	path: string;
	matches: readonly Match[];
	pop: boolean;
}): Loaded | undefined {
	// Why no module load here: `ClientRoute` loads its module, and the transition waits for it.
	return (
		(pop ? keptPages.get(entryOf(history.state) ?? -1) : undefined) ??
		viewNow(matches) ??
		(handoff?.path === path ? handoff.done : undefined)
	);
}

function entryOf(state: unknown): number | undefined {
	const value: unknown =
		typeof state === "object" && state != null ? Reflect.get(state, "ebi") : undefined;
	return typeof value === "number" ? value : undefined;
}

/** Starts a query without waiting for it. A failure shows in the page's own query, so the prefetch ignores it. */
function warm(client: QueryClient, options: QueryOptionsLike): void {
	void client.query(options).catch(ignore);
}

function searchOrNull(route: RouteDef, query: string): unknown {
	try {
		return routeSearch(route, query);
	} catch {
		return null;
	}
}

function prefetchQueries(path: string, client: QueryClient): void {
	const query = path.includes("?") ? path.slice(path.indexOf("?")) : "";
	for (const match of findMatches(path) ?? []) {
		const search = searchOrNull(match.route, query);
		// Invalid search params: the page itself reports them, so the prefetch skips the route.
		if (search == null) {
			break;
		}
		match.route.prefetch?.({
			params: match.params,
			search,
			prefetch: (options) => {
				warm(client, options);
			},
		});
	}
}

// ---------- router ----------

type Navigation = {
	state: "idle" | "loading" | "submitting";
	formAction?: string;
	location?: string;
};
type NavigateOptions = { replace?: boolean };
type State = {
	url: string;
	segments: Segment[];
	leaf: Payload["leaf"];
	queries?: Payload["queries"];
};
/**
 * Fills the holes of the shells that a navigation showed at once. A page that the visitor left keeps
 * its shells. Returns the redirect to follow, if any: the holes' own, or a document load of the page
 * when they failed, such as on a 401, so the server's answer shows.
 */
async function fillHoles(
	path: string,
	page: readonly Segment[],
	setState: Dispatch<SetStateAction<State>>,
): Promise<Redirect | undefined> {
	const keys = page.filter((segment) => shells.has(segment)).map((segment) => segment.key);
	if (keys.length === 0) {
		return undefined;
	}
	let filled: Loaded;
	try {
		filled = await fetchDynamic(path, keys);
	} catch {
		return { to: path, document: true };
	}
	if (!Array.isArray(filled)) {
		return filled;
	}
	startTransition(() => {
		setState((current) => {
			if (current.url !== path) {
				return current;
			}
			const segments = current.segments.map(
				(segment) => filled.find((next) => next.key === segment.key) ?? segment,
			);
			shown = segments;
			return { ...current, segments };
		});
	});
	return undefined;
}

type RouterApi = {
	url: URL;
	location: Location;
	segments: Segment[];
	/** The page route and its params. */
	leaf: Payload["leaf"];
	navigation: Navigation;
	navigate: (to: string, options?: NavigateOptions) => void;
	prefetch: (to: string) => void;
};

/** A prefetched page, rendered hidden at the outlet where it leaves the page on screen. */
type HiddenView = {
	path: string;
	segments: Segment[];
	leaf: Payload["leaf"];
	/** The first segment that differs from the page on screen. */
	depth: number;
	api: RouterApi;
	/** Marks the hidden render in the DOM once React commits all of it. */
	token: string;
};

type OutletValue = {
	segments: Segment[];
	depth: number;
	queries?: Payload["queries"];
	/** Where the payload's route error renders, if it has one. */
	plan?: ErrorPlan | undefined;
	hidden?: HiddenView | null;
};
const OutletContext = createContext<OutletValue>({ segments: [], depth: 0 });

/** The React key of a segment: a layout keeps its state when only its params change, a page does not. */
function segmentKey(segments: readonly Segment[], depth: number): string | undefined {
	const segment = segments[depth];
	return depth === segments.length - 1 ? segment?.key : segment?.id;
}

/**
 * The depth where a hidden page can render: the first segment whose key differs from the page on
 * screen, below the same layouts. `undefined` when the root differs or a segment has an error.
 */
function hiddenDepth(current: readonly Segment[], next: readonly Segment[]): number | undefined {
	if (next.some((segment) => segment.error != null)) {
		return undefined;
	}
	for (let depth = 0; depth < next.length; depth++) {
		if (segmentKey(current, depth) !== segmentKey(next, depth)) {
			return depth > 0 ? depth : undefined;
		}
		if (current[depth]?.key !== next[depth]?.key) {
			return undefined;
		}
	}
	return undefined;
}

/** Thrown on the server to hand a boundary to the client. Its digest keeps it out of the error logs. */
export const CLIENT_RENDER_DIGEST = "ebi-client-render";
const CLIENT_RENDER = Object.assign(new Error(CLIENT_RENDER_DIGEST), {
	digest: CLIENT_RENDER_DIGEST,
});

/** Puts the server's query results into the client, once, where the document's payload arrives. */
function seed(client: QueryClient, queries: readonly QueryEntry[]): void {
	for (const entry of queries) {
		if (entry.ok) {
			client.setQueryData(entry.key, entry.data, { updatedAt: entry.at });
		} else if (entry.late != null && isBrowser) {
			// Missed the server's time budget: resume the server's own request instead of starting another.
			const { late } = entry;
			warm(client, { queryKey: entry.key, queryFn: async () => late });
		}
	}
}

/**
 * The segment component. Why an object key: a minifier renames a function but keeps a property name,
 * and the function takes its name from the key. The server finds the name in a component stack.
 */
const segmentComponents = {
	EbiSegment({ depth }: { depth: number }): ReactNode {
		const outlet = useContext(OutletContext);
		const router = useContext(RouterContext);
		const segment = outlet.segments[depth];
		if (segment == null) {
			return null;
		}
		const { plan } = outlet;
		if (plan != null && depth >= plan.depth) {
			if (depth === plan.depth) {
				return <RenderBoundary boundary={plan.boundary} error={plan.error} />;
			}
			return plan.depth === -1 && depth === 0 ? <RenderDefault error={plan.error} /> : null;
		}
		const isLeaf = depth === outlet.segments.length - 1;
		// The page's streamed queries. In a PPR shell this never resolves, so the nearest Suspense fallback is the shell.
		if (isLeaf && outlet.queries != null) {
			const entries = use(outlet.queries);
			// A query missed the server's budget. The server hands this boundary to the client, which renders it
			// fresh and resumes the server's request. Hydrating it instead would race the late data.
			if (!isBrowser && entries.some((entry) => !entry.ok && entry.late != null)) {
				throw CLIENT_RENDER;
			}
		}
		const { hidden } = outlet;
		// Why an `Activity` for each segment: the hidden page renders in one at its depth, and a click
		// shows that same one, so React keeps what it rendered. The key matches the page's own.
		return [
			<Activity key={segmentKey(outlet.segments, depth)} mode="visible">
				<SegmentContent outlet={outlet} depth={depth} api={router} />
				{/* Why: the hidden page has two children here, and a click must keep its first. */}
				{null}
			</Activity>,
			hidden?.depth === depth ? (
				<Activity key={segmentKey(hidden.segments, depth)} mode="hidden">
					<SegmentContent
						outlet={{ segments: hidden.segments, depth }}
						depth={depth}
						api={hidden.api}
					/>
					<template data-ebi-hidden={hidden.token} />
				</Activity>
			) : null,
		];
	},
};

/** One segment's element, with its route's error boundary, under the router of its page. */
function SegmentContent({
	outlet,
	depth,
	api,
}: {
	outlet: OutletValue;
	depth: number;
	api: RouterApi | null;
}): ReactNode {
	const segment = outlet.segments[depth];
	if (segment == null) {
		return null;
	}
	const isLeaf = depth === outlet.segments.length - 1;
	const content = (
		<OutletContext key={isLeaf ? segment.key : segment.id} value={{ ...outlet, depth: depth + 1 }}>
			{
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Flight decodes the element; the core types it `unknown` because it imports no React.
				segment.element as ReactNode
			}
		</OutletContext>
	);
	// Why the top segment too: with no route boundary, an error in the browser shows ebi's error page.
	const bounded =
		segment.boundary == null && depth > 0 ? (
			content
		) : (
			<RouteErrorBoundary
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Flight decodes the client reference to the component.
				fallback={segment.boundary as ComponentType | undefined}
				// Why the segments: each commit, such as a navigation or a dev refresh, makes a new list.
				resetKey={outlet.segments}
			>
				{content}
			</RouteErrorBoundary>
		);
	return <RouterContext value={api}>{bounded}</RouterContext>;
}
// oxlint-disable-next-line typescript/unbound-method -- the method reads no `this`; the object only names it.
const SegmentAt = segmentComponents.EbiSegment;

/**
 * The name of each segment frame in a component stack. Why: the server renderer has no error
 * boundaries, so the server counts these frames in an error's component stack to find the segment
 * that threw. A frame can read `at EbiSegment (` or `at Object.EbiSegment (`.
 */
export const SEGMENT_FRAME = `${SegmentAt.name} (`;

/** Renders the child segment of the current layout. */
export function Outlet(): ReactNode {
	return <SegmentAt depth={useContext(OutletContext).depth} />;
}

/** How long a pointer rests on a link before the router prefetches it. */
const INTENT_MS = 65;

function sameOriginAnchor(target: EventTarget | null): HTMLAnchorElement | null {
	const anchor = target instanceof Element ? target.closest("a") : null;
	if (
		anchor == null ||
		anchor.href === "" ||
		anchor.target !== "" ||
		anchor.hasAttribute("download") ||
		anchor.dataset.reload != null
	) {
		return null;
	}
	return new URL(anchor.href).origin === location.origin ? anchor : null;
}

/**
 * Whether the visitor or the network asks for fewer bytes: Save-Data, 2G, or `prefers-reduced-data`.
 * Why a copy of the runtime's: a module that both import would be one more chunk on each page.
 */
function savesData(): boolean {
	const connection: unknown = Reflect.get(navigator, "connection");
	const saveData = connection != null && Reflect.get(connection, "saveData") === true;
	const type: unknown = connection == null ? undefined : Reflect.get(connection, "effectiveType");
	return (
		saveData ||
		type === "2g" ||
		type === "slow-2g" ||
		matchMedia("(prefers-reduced-data: reduce)").matches
	);
}

/** Whether a link shows in the viewport. */
function inView(anchor: HTMLAnchorElement): boolean {
	const box = anchor.getBoundingClientRect();
	return (
		box.width > 0 &&
		box.bottom > 0 &&
		box.right > 0 &&
		box.top < innerHeight &&
		box.left < innerWidth
	);
}

/**
 * Starts `ahead` for the pages that the viewport links to, in page order, up to `AHEAD_MAX`. Why not
 * under Save-Data, on 2G, or in a hidden tab: those visitors pay for each byte, or see no page.
 */
function prefetchInView(): void {
	if (leaving || document.hidden || savesData()) {
		return;
	}
	const here = location.pathname + location.search;
	const paths = new Set<string>();
	for (const element of document.querySelectorAll<HTMLAnchorElement>("a[href]")) {
		if (paths.size >= AHEAD_MAX) {
			break;
		}
		const anchor = sameOriginAnchor(element);
		const url = anchor != null && inView(anchor) ? new URL(anchor.href) : null;
		const path = url == null ? here : url.pathname + url.search;
		if (path !== here && !isResource(path)) {
			paths.add(path);
		}
	}
	for (const path of paths) {
		startAhead(path, { whole: false });
	}
}

function isPlainClick(event: MouseEvent): boolean {
	return (
		!event.defaultPrevented &&
		event.button === 0 &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.shiftKey &&
		!event.altKey
	);
}

/**
 * A segment's `ErrorBoundary`. Why a client route loads its module: only the module knows its
 * boundary, so the server sends a client segment with none. It loads as `ClientRoute` loads it.
 */
function boundaryOf(segment: Segment): unknown {
	if (segment.error == null || routesById.get(segment.id)?.client == null) {
		return segment.boundary;
	}
	const loading = loadClient(segment.id);
	// Why: a module that failed to load must not throw above every boundary. A parent boundary renders.
	return Reflect.get(loading, "status") === "rejected" ? undefined : use(loading).ErrorBoundary;
}

function createQueryClient(): QueryClient {
	return new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
}

/**
 * The browser's one Query client: the document owns it. Why not `useState`: a query that suspends
 * with no `Suspense` boundary above it suspends the root, so React drops the root's state and
 * renders it again. A client in that state would be new on each retry, and each new client would
 * start the query again, in a loop. The server makes a client for each request instead, because a
 * client shared between requests would give one visitor's data to another.
 */
let browserQueryClient: QueryClient | undefined;

/** The pages whose router objects the router keeps: the page on screen, the hidden page, one more. */
const API_PAGES_MAX = 3;

/** The URL and location of each recent path. Why: a page keeps one `location` object for its path. */
const locations = new Map<string, { url: URL; location: Location }>();
function locationOf(path: string): { url: URL; location: Location } {
	let entry = locations.get(path);
	if (entry == null) {
		const url = new URL(path, "http://ebi.local");
		entry = {
			url,
			location: {
				pathname: url.pathname,
				search: url.search,
				hash: url.hash,
				state: null,
				key: url.pathname + url.search,
			},
		};
	}
	locations.delete(path);
	locations.set(path, entry);
	if (locations.size > API_PAGES_MAX) {
		locations.delete(locations.keys().next().value ?? "");
	}
	return entry;
}

/** The router root. The ssr and browser entries render it with the document's payload. */
export function Router({ initial }: { initial: Payload }): ReactNode {
	const [client] = useState(() =>
		isBrowser ? (browserQueryClient ??= createQueryClient()) : createQueryClient(),
	);
	const [state, setState] = useState<State>(() => {
		// Why here: the payload arrives once, and the page's queries must hold their data before the
		// page renders. A settled promise seeds at once; else this callback runs before React's own.
		const queries = initial.queries as ReadablePromise<readonly QueryEntry[]> | null | undefined;
		if (queries?.status === "fulfilled" && queries.value != null) {
			seed(client, queries.value);
		} else {
			void queries?.then((value) => {
				seed(client, value);
				return null;
			}, ignore);
		}
		if (isBrowser) {
			shown = initial.segments;
			currentEntry = entryOf(history.state) ?? nextEntry++;
			const existing: unknown = history.state;
			history.replaceState(
				{ ...(typeof existing === "object" ? existing : null), ebi: currentEntry },
				"",
			);
		}
		return {
			url: initial.url,
			segments: initial.segments,
			leaf: initial.leaf,
			queries: initial.queries,
		};
	});
	const [navigation, setNavigation] = useState<Navigation>({ state: "idle" });
	const [hidden, setHidden] = useState<Pick<
		HiddenView,
		"path" | "segments" | "leaf" | "token"
	> | null>(null);

	const navigate = useCallback(
		async (to: string, { replace = false, pop = false } = {}): Promise<void> => {
			const target = new URL(to, location.href);
			const path = target.pathname + target.search;
			const matches = routerMatches(target, { replace });
			const leaf = matches?.at(-1);
			if (matches == null || leaf == null) {
				return;
			}
			const id = ++latestNavigation;
			navigationAbort?.abort();
			pendingHref = pop ? null : target.href;
			prefetchQueries(path, client);
			let loaded = viewWithNoWait({ path, matches, pop });
			if (loaded == null) {
				setNavigation({ state: "loading", location: path });
				try {
					loaded = await waitFor(path);
				} catch {
					// The payload failed: a document load still works, and shows the server's error page.
					if (id === latestNavigation) {
						loadDocument(target.href);
					}
					return;
				}
				if (id !== latestNavigation) {
					return;
				}
			} else {
				// The navigation needs no request, so the prefetch ends. Its hidden page goes on screen below.
				hiddenPath = null;
				dropHandoff(true);
				dropAhead();
			}
			if (loaded == null) {
				loadDocument(target.href);
				return;
			}
			if (!Array.isArray(loaded)) {
				// Why the move: on back or forward, the redirect replaces the entry that the visitor went to,
				// so that entry must be the current one first. A push keeps its URL until the redirect commits.
				moveEntry({ pop, replace: !pop, href: location.href });
				await follow(loaded);
				return;
			}
			pendingHref = null;
			moveEntry({ pop, replace, href: target.href });
			const ready = readyHidden(loaded);
			const committed = ready ?? loaded;
			shown = committed;
			hiddenView = null;
			const commit = (): void => {
				setNavigation({ state: "idle" });
				setHidden(null);
				setState({
					url: path,
					segments: committed,
					leaf: { id: leaf.route.id, params: leaf.params },
				});
			};
			// Why not a transition: React renders a transition after the browser's next frame. The hidden
			// page already rendered in full, so this update shows it in the click's own task.
			if (ready == null) {
				startTransition(commit);
			} else {
				commit();
			}
			if (!pop) {
				globalThis.scrollTo(0, 0);
			}
			const hole = await fillHoles(path, committed, setState);
			if (hole != null && id === latestNavigation) {
				await follow(hole);
			}

			async function follow(redirect: Redirect): Promise<void> {
				if (redirect.document) {
					loadDocument(redirect.to);
				} else {
					await navigate(redirect.to, { replace: true });
				}
			}
		},
		[client],
	);

	const prefetch = useCallback(
		(to: string): void => {
			if (leaving) {
				return;
			}
			const target = new URL(to, location.href);
			const path = target.pathname + target.search;
			// The page on screen: nothing to load. A pointer that rests on its own link asks for it.
			if (path === location.pathname + location.search) {
				return;
			}
			prefetchQueries(path, client);
			// Why one path: a page that needs no fetch makes no request in `fetchView`, which also loads its modules.
			startHandoff(path);
		},
		[client],
	);

	useEffect(() => {
		// Why the anchor stays after its prefetch: one hover is one intent. Chrome sends `mouseover`
		// again when the page changes under a resting pointer, and that is not a new intent.
		let pending: { anchor: HTMLAnchorElement; timer: ReturnType<typeof setTimeout> } | null = null;
		const arm = (event: Event): void => {
			const anchor = sameOriginAnchor(event.target);
			if (anchor == null || pending?.anchor === anchor) {
				return;
			}
			if (pending != null) {
				clearTimeout(pending.timer);
			}
			const timer = setTimeout(() => {
				const target = new URL(anchor.href);
				hiddenPath = target.pathname + target.search;
				prefetch(anchor.href);
			}, INTENT_MS);
			pending = { anchor, timer };
		};
		const disarm = (event: MouseEvent): void => {
			if (pending == null) {
				return;
			}
			if (event.relatedTarget instanceof Node && pending.anchor.contains(event.relatedTarget)) {
				return;
			}
			clearTimeout(pending.timer);
			pending = null;
		};
		// A press of a mouse or pen starts the whole page about 100 ms before the click. Why not touch: a
		// touch press starts each scroll, and `touchstart` already arms the intent. A press that ends with
		// no click, such as a drag, aborts the fetch.
		let pressed: string | null = null;
		let release: ReturnType<typeof setTimeout> | undefined;
		const onPointerDown = (event: PointerEvent): void => {
			const anchor =
				event.pointerType === "touch" || !isPlainClick(event)
					? null
					: sameOriginAnchor(event.target);
			const url = anchor == null ? null : new URL(anchor.href);
			const path = url == null ? null : url.pathname + url.search;
			if (path == null || path === location.pathname + location.search || isResource(path)) {
				return;
			}
			prefetchQueries(path, client);
			startAhead(path, { whole: true });
			pressed = path;
		};
		const unpress = (): void => {
			if (pressed != null) {
				dropPressed(pressed);
				pressed = null;
			}
		};
		// Why a timer: the click comes after `pointerup` in the same input, and takes the page first.
		const onPointerUp = (): void => {
			clearTimeout(release);
			release = setTimeout(unpress, 0);
		};
		const onClick = (event: MouseEvent): void => {
			const anchor = sameOriginAnchor(event.target);
			if (anchor == null || !isPlainClick(event)) {
				return;
			}
			const url = new URL(anchor.href);
			if (url.pathname === location.pathname && url.search === location.search && url.hash !== "") {
				return;
			}
			event.preventDefault();
			void navigate(anchor.href);
		};
		async function submit(action: URL, body: FormData): Promise<void> {
			setNavigation({ state: "submitting", formAction: action.pathname + action.search });
			const sentAt = latestNavigation;
			let payload: NavPayload;
			try {
				payload = await fetchPayload(action, {
					method: "POST",
					body,
					headers: { "x-ebi": "action" },
				});
			} catch (error) {
				// The session ended, or middleware redirected the POST, as to a login page: a document load
				// of the form's target gets the server's answer. Why not send the form again: a redirect
				// does not show that the action did not run.
				if (error instanceof NoPayloadError && (error.status === 401 || error.status === 0)) {
					// Why idle: a document answer such as a 204 leaves this page in place.
					setNavigation({ state: "idle" });
					// Why the check: the visitor went to another page during the POST.
					if (sentAt === latestNavigation) {
						loadDocument(action.href);
					}
					return;
				}
				throw error;
			}
			// Why: the visitor went to another page during the POST, so the answer belongs to a page that
			// is gone. Why the updater: a newer navigation can own the state now.
			if (sentAt !== latestNavigation) {
				setNavigation((current) => (current.state === "submitting" ? { state: "idle" } : current));
				return;
			}
			if (payload.redirect != null) {
				forgetPages();
				setNavigation({ state: "idle" });
				if (payload.reload === true) {
					loadDocument(payload.redirect);
					return;
				}
				await navigate(payload.redirect);
				return;
			}
			forgetPages();
			// The new leaf segment carries the action's result, so the page on screen is current again.
			shownIsCurrent = true;
			startTransition(() => {
				setNavigation({ state: "idle" });
				setState((current) => {
					const segments = [...current.segments.slice(0, -1), ...payload.segments];
					shown = segments;
					return { ...current, segments };
				});
			});
		}
		const onSubmit = (event: SubmitEvent): void => {
			const form = event.target;
			if (event.defaultPrevented || !(form instanceof HTMLFormElement)) {
				return;
			}
			const { submitter } = event;
			const { action, method } = formTarget(form, submitter);
			if (method !== "post") {
				return;
			}
			// Why not a resource route: it answers the browser itself, such as with a 303 after a write.
			if (action.origin !== location.origin || isResource(action.pathname + action.search)) {
				return;
			}
			event.preventDefault();
			submit(action, new FormData(form, submitter)).catch((error: unknown) => {
				setNavigation({ state: "idle" });
				reportError(error);
			});
		};
		// Why: the back/forward cache can restore the page as it was during a navigation or a submit.
		const onPageShow = (event: PageTransitionEvent): void => {
			if (event.persisted) {
				leaving = false;
				setNavigation({ state: "idle" });
			}
		};
		const onPop = (): void => {
			// Why: a fragment link adds an entry for the page on screen. It has no state until `onHash` gives
			// it the page's id, and Chrome sends `popstate` for it before `hashchange`.
			if ((entryOf(history.state) ?? currentEntry) !== currentEntry) {
				void navigate(location.href, { pop: true });
			}
		};
		const onHash = (): void => {
			if (history.state == null) {
				history.replaceState({ ebi: currentEntry }, "");
			}
		};
		document.addEventListener("mouseover", arm, { passive: true });
		document.addEventListener("focusin", arm);
		document.addEventListener("touchstart", arm, { passive: true });
		document.addEventListener("mouseout", disarm, { passive: true });
		document.addEventListener("pointerdown", onPointerDown, { passive: true });
		document.addEventListener("pointerup", onPointerUp, { passive: true });
		document.addEventListener("pointercancel", unpress);
		document.addEventListener("dragstart", unpress);
		document.addEventListener("click", onClick);
		document.addEventListener("submit", onSubmit);
		globalThis.addEventListener("popstate", onPop);
		globalThis.addEventListener("hashchange", onHash);
		globalThis.addEventListener("pageshow", onPageShow);
		return () => {
			document.removeEventListener("mouseover", arm);
			document.removeEventListener("focusin", arm);
			document.removeEventListener("touchstart", arm);
			document.removeEventListener("mouseout", disarm);
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("pointerup", onPointerUp);
			document.removeEventListener("pointercancel", unpress);
			document.removeEventListener("dragstart", unpress);
			clearTimeout(release);
			unpress();
			document.removeEventListener("click", onClick);
			document.removeEventListener("submit", onSubmit);
			globalThis.removeEventListener("popstate", onPop);
			globalThis.removeEventListener("hashchange", onHash);
			globalThis.removeEventListener("pageshow", onPageShow);
		};
	}, [client, navigate, prefetch]);

	// Why after each commit: on an app, most navigations swap the page, and the new page has new
	// links. Why at idle: the page's own work goes first. The next navigation drops what this starts.
	useEffect(() => {
		if (typeof requestIdleCallback !== "function") {
			const timer = setTimeout(prefetchInView, 1);
			return () => {
				clearTimeout(timer);
			};
		}
		const handle = requestIdleCallback(prefetchInView);
		return () => {
			cancelIdleCallback(handle);
		};
	}, [state.segments]);

	// Why: in development, plugin-rsc sends `rsc:update` after a server module changes, and the routes
	// module sends `ebi:routes` after the routes file changes. The router fetches the page's server
	// segments again and renders them in place, so client state and the Query cache stay.
	useEffect(() => {
		const hot = import.meta.hot;
		if (hot == null) {
			return;
		}
		const refresh = (): void => {
			// Why the prefetch too: a request that started before the edit has the old code's output. The
			// generation drops its response, so the request itself can finish.
			generation += 1;
			keptPages.clear();
			clearTimeout(handoff?.timer);
			handoff = null;
			dropAhead();
			shown = [];
			shownIsCurrent = false;
			void (pendingHref == null ? navigate(location.href, { pop: true }) : navigate(pendingHref));
		};
		const swapRoutes = (): void => {
			routesById = indexRoutes();
			findMatches = compileRoutes(routes);
			clientModules.clear();
			refresh();
		};
		hot.on("rsc:update", refresh);
		globalThis.addEventListener("ebi:routes", swapRoutes);
		return () => {
			hot.off("rsc:update", refresh);
			globalThis.removeEventListener("ebi:routes", swapRoutes);
		};
	}, [navigate]);

	useEffect(() => {
		renderHidden = (path, segments) => {
			if (path == null || segments == null) {
				hiddenView = null;
				startTransition(() => {
					setHidden(null);
				});
				return;
			}
			const leaf = findMatches(path)?.at(-1);
			if (leaf == null) {
				return;
			}
			const token = String(++hiddenTokens);
			hiddenView = { path, segments, token };
			// Why a transition: the hidden render waits for each server boundary on its way to hydrate, so
			// an urgent update never replaces a boundary that has not hydrated.
			startTransition(() => {
				setHidden({ path, segments, leaf: { id: leaf.route.id, params: leaf.params }, token });
			});
		};
		return () => {
			renderHidden = undefined;
		};
	}, []);

	const plan = errorPlan(state.segments, boundaryOf);
	const routeError = plan?.error;
	// Why: in development, a route error also opens Vite's error overlay, with the code and fix of an
	// `EbiError`. The boundary still renders under it, as it does in production.
	useEffect(() => {
		if (import.meta.env.DEV && routeError?.kind === "error") {
			void import("./dev-overlay.js").then(async ({ showDevOverlay }) =>
				showDevOverlay(routeError),
			);
		}
	}, [routeError]);

	const [apis] = useState(() => new Map<Segment[], RouterApi>());
	/**
	 * The router object of a page. Why one for each page: the hidden page renders with its object, and
	 * a click shows that page with the same object, so its hooks and effects do not run again. A hover
	 * that changes the hidden page leaves the object of the page on screen as it is.
	 */
	const apiOf = (path: string, page: State): RouterApi => {
		const idle =
			page === state ? navigation.state === "idle" && navigation.formAction == null : true;
		const kept = idle ? apis.get(page.segments) : undefined;
		if (kept != null) {
			// The most recent page goes last, so the cap drops the least recent one.
			apis.delete(page.segments);
			apis.set(page.segments, kept);
			return kept;
		}
		const { url, location: pageLocation } = locationOf(path);
		const made: RouterApi = {
			url,
			location: pageLocation,
			segments: page.segments,
			leaf: page.leaf,
			navigation: idle ? { state: "idle" } : navigation,
			navigate: (to, options) => {
				void navigate(to, options);
			},
			prefetch,
		};
		if (idle) {
			apis.set(page.segments, made);
			if (apis.size > API_PAGES_MAX) {
				apis.delete(apis.keys().next().value ?? []);
			}
		}
		return made;
	};
	const api = apiOf(state.url, state);
	const hiddenAt = hidden == null ? undefined : hiddenDepth(state.segments, hidden.segments);
	const hiddenApi = hidden == null ? null : apiOf(hidden.path, { ...hidden, url: hidden.path });

	const hiddenOutlet =
		hidden == null || hiddenAt == null || hiddenApi == null
			? null
			: { ...hidden, depth: hiddenAt, api: hiddenApi };

	return (
		<RouterContext value={api}>
			<QueryClientProvider client={client}>
				<OutletContext
					value={{
						segments: state.segments,
						depth: 0,
						queries: state.queries,
						plan,
						hidden: hiddenOutlet,
					}}
				>
					<SegmentAt depth={0} />
				</OutletContext>
			</QueryClientProvider>
		</RouterContext>
	);
}

// ---------- hooks (a React Router-shaped subset) ----------

function useRouter(): RouterApi {
	const router = useContext(RouterContext);
	if (router == null) {
		throw new EbiError({ code: "EBI_NO_ROUTER" });
	}
	return router;
}

export type Location = {
	pathname: string;
	search: string;
	hash: string;
	state: null;
	key: string;
};

/**
 * The current location. Why the router owns the object: it stays the same between renders of one
 * navigation, as in React Router, so a component can compare it with a stored location during render.
 */
export function useLocation(): Location {
	return useRouter().location;
}

export function useSearchParams(): [
	URLSearchParams,
	(next: URLSearchParams | Record<string, string>) => void,
] {
	const { url, navigate } = useRouter();
	return [
		url.searchParams,
		(next) => {
			navigate(`${url.pathname}?${new URLSearchParams(next).toString()}`);
		},
	];
}

/**
 * The params of the current page. Name its path pattern to type them.
 *
 * @example
 * const { endpointId } = useParams<"/endpoints/:endpointId">();
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the page; the type comes from the route table.
export function useParams<Path extends RoutePath = RoutePath>(): PathParams<Path> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the router matched the page by this pattern, so it has these params.
	return useRouter().leaf.params as PathParams<Path>;
}

/**
 * The search params of the current page, validated by the page's `search` schema. Name its path
 * pattern to type them.
 *
 * @example
 * const { tab } = useSearch<"/endpoints/:endpointId">();
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the page; the type comes from its schema.
export function useSearch<Path extends RoutePath = RoutePath>(): SearchOutput<Path> {
	const { url, leaf } = useRouter();
	const page = routesById.get(leaf.id);
	const search = url.search;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `routeSearch` validated the params with this page's schema.
	return useMemo(
		() => (page == null ? searchRecord(search) : routeSearch(page, search)),
		[page, search],
	) as SearchOutput<Path>;
}

export function useNavigation(): Navigation {
	return useRouter().navigation;
}

export function useNavigate(): (to: string | number, options?: NavigateOptions) => void {
	const { navigate } = useRouter();
	return (to, options) => {
		if (typeof to === "number") {
			history.go(to);
		} else {
			navigate(to, options);
		}
	};
}

/** Prefetches a path's segments and queries, as hover intent does. */
export function usePrefetch(): (to: string) => void {
	return useRouter().prefetch;
}

type NavLinkProps = Omit<ComponentProps<"a">, "href" | "className"> & {
	to: string;
	className?: string | ((state: { isActive: boolean; isPending: boolean }) => string);
	end?: boolean;
};

export function NavLink({ to, className, end = false, ...rest }: NavLinkProps): ReactNode {
	const { pathname } = useLocation();
	const isActive = end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
	return (
		<a
			href={to}
			aria-current={isActive ? "page" : undefined}
			className={
				typeof className === "function" ? className({ isActive, isPending: false }) : className
			}
			{...rest}
		/>
	);
}

// ---------- route data hooks ----------

export type UIMatch = {
	id: string;
	pathname: string;
	params: Params;
	data: unknown;
	loaderData: unknown;
	handle: unknown;
};

/**
 * Each segment of the current page, outermost first, with its loader data and `handle`. A server
 * route's `handle` comes in the payload as a client reference; a client route's comes from its module.
 */
export function useMatches(): UIMatch[] {
	const { url, segments, leaf } = useRouter();
	return segments.map((segment) => ({
		id: segment.id,
		pathname: url.pathname,
		params: leaf.params,
		data: segment.data,
		loaderData: segment.data,
		handle:
			typeof routesById.get(segment.id)?.client === "function"
				? use(loadClient(segment.id)).handle
				: segment.handle,
	}));
}

/** The loader data of a route in the current page, by route id, or `undefined`. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the type of that route's loader data.
export function useRouteLoaderData<T = unknown>(id: string): T | undefined {
	const { segments } = useRouter();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type comes from that route's loader, which the Flight payload cannot carry.
	return segments.find((segment) => segment.id === id)?.data as T | undefined;
}

type FetcherState = { state: "idle" | "submitting"; formAction?: string; data?: unknown };

export type Fetcher<T> = {
	state: "idle" | "submitting" | "loading";
	formAction: string | undefined;
	data: T | undefined;
	submit: (
		body: FormData | Record<string, string>,
		options?: { action?: string; method?: string },
	) => void;
	Form: (props: ComponentProps<"form">) => ReactNode;
};

/**
 * Submits to a route's action without a navigation, as React Router's `useFetcher` does. The page
 * stays; `data` holds the action's result. A redirect from the action navigates.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the type of the action's data.
export function useFetcher<T = unknown>(): Fetcher<T> {
	const { url, navigate } = useRouter();
	const [state, setState] = useState<FetcherState>({ state: "idle" });
	const submit = useCallback(
		(body: FormData | Record<string, string>, options: { action?: string } = {}): void => {
			const action = new URL(options.action ?? url.pathname + url.search, location.href);
			const form = body instanceof FormData ? body : new FormData();
			if (!(body instanceof FormData)) {
				for (const [name, value] of Object.entries(body)) {
					form.append(name, value);
				}
			}
			const formAction = action.pathname + action.search;
			setState((current) => ({ ...current, state: "submitting", formAction }));
			void fetchPayload(action, { method: "POST", body: form, headers: { "x-ebi": "action" } })
				.then((payload) => {
					forgetPages();
					setState({ state: "idle", formAction, data: payload.actionData });
					if (payload.redirect != null) {
						if (payload.reload === true) {
							loadDocument(payload.redirect);
						} else {
							navigate(payload.redirect);
						}
					}
					return null;
				})
				.catch((error: unknown) => {
					setState({ state: "idle", formAction });
					// The session ended: a document load of the action's target gets the server's answer,
					// such as a redirect to its login page.
					if (error instanceof NoPayloadError && (error.status === 401 || error.status === 0)) {
						loadDocument(action.href);
						return;
					}
					reportError(error);
				});
		},
		[url, navigate],
	);
	const Form = useMemo(
		() =>
			function FetcherForm({ onSubmit, ...props }: ComponentProps<"form">): ReactNode {
				return (
					<form
						method="post"
						{...props}
						onSubmit={(event) => {
							onSubmit?.(event);
							if (event.defaultPrevented) {
								return;
							}
							event.preventDefault();
							const element = event.currentTarget;
							const { submitter } = event.nativeEvent;
							submit(new FormData(element, submitter), {
								action: formTarget(element, submitter).action.href,
							});
						}}
					/>
				);
			},
		[submit],
	);
	return {
		state: state.state,
		formAction: state.formAction,
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type comes from the action, which the Flight payload cannot carry.
		data: state.data as T | undefined,
		submit,
		Form,
	};
}

/** Navigates when it renders, as React Router's `<Navigate>` does. */
export function Navigate({ to, replace = false }: { to: string; replace?: boolean }): null {
	const { navigate } = useRouter();
	useEffect(() => {
		navigate(to, { replace });
	}, [navigate, to, replace]);
	return null;
}
