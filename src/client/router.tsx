"use client";
// The client router: segment owners, intent prefetch, TanStack Query seeding, and form submits.
// It also renders on the server (ssr environment) for the first HTML.
// Why a virtual module: it is TanStack Query when the app uses it, and a stub with no query-core when not.
import type { QueryClient } from "virtual:ebi/query";
import { QueryClientProvider, createQueryClient } from "virtual:ebi/query";
import {
	createContext,
	startTransition,
	Suspense,
	use,
	useCallback,
	useContext,
	useEffect,
	useInsertionEffect,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type {
	ComponentProps,
	ComponentType,
	Dispatch,
	ReactElement,
	ReactNode,
	SetStateAction,
} from "react";
import routes from "virtual:ebi/routes";

import type { HoleError, HoleSlot, holePayload } from "./hole.js";
import { EbiError } from "../core/errors.js";
import { routeSearch, searchRecord } from "../core/href.js";
import type { PathParams, RoutePath, SearchOutput } from "../core/href.js";
import { isDocumentTag, relOf, segmentHead } from "../core/head.js";
import type { RouteErrorValue } from "../core/route-error.js";
import {
	compileRoutes,
	PAYLOAD_KEY,
	PAYLOAD_SEGMENT,
	SEGMENT_PARTIAL,
	segmentFile,
	walkRoutes,
} from "../core/routes.js";
import { PAYLOAD_ACCEPT } from "../core/transport.js";
import {
	errorPlan,
	RenderBoundary,
	RenderDefault,
	RouteErrorBoundary,
	toRouteError,
} from "./route-error.js";
import type { ErrorPlan } from "./route-error.js";
import { readPayload } from "./transport.js";
import type {
	BuiltPage,
	Match,
	MetaDescriptor,
	NavPayload,
	Params,
	Payload,
	QueriesSettled,
	QueryEntry,
	QueryOptionsLike,
	RouteDef,
	RouteQueries,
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
		super(`ebi: expected a payload, got status ${status}`);
		this.name = "NoPayloadError";
		this.status = status;
	}
}

/**
 * Whether an action's answer that is not a payload goes to a document load of the form's target: a 401,
 * or a redirect, opaque (status 0) or readable, such as a 300. The browser then follows the server.
 */
function loadsDocument({ status }: NoPayloadError): boolean {
	return status === 401 || status === 0 || (status >= 300 && status < 400);
}

/**
 * The route error for an action's answer that is not a payload, such as the 403 of the origin check, a
 * 405, or a 500 page. A 2xx, such as a 201, has none: the action ran, and the page stays.
 */
function statusError({ status }: NoPayloadError): RouteErrorValue | undefined {
	// Why no status text: an HTTP/2 answer has none. Why not `routeErrorOf`, which adds one: it brings
	// the error codes into the client bundle.
	return status < 400 ? undefined : { kind: "response", status, statusText: "" };
}

/** Whether an action's answer changed data: it asks for a reload, or it redirects. */
function changedData(payload: NavPayload): boolean {
	return payload.revalidate === true || payload.redirect != null;
}

/** The fetcher reloads, once a `useFetcher` renders. Why: an app with no fetcher ships none of it. */
let fetcherReloads:
	| {
			reload: (committed: number) => Promise<void>;
			start: (id: number, to?: string, action?: URL) => void;
	  }
	| undefined;

/** The payload of a navigation or action request. */
async function fetchPayload(
	url: string | URL,
	init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> },
): Promise<NavPayload> {
	// Why `manual`: fetch must not follow a redirect to a login page, maybe on another origin. The
	// opaque answer (status 0) causes a document load, which follows it. Why `no-store`: the HTTP cache
	// must not keep such a redirect for the next request.
	// Why `accept` on each request, a POST too: the server sends JSON text only to a browser that
	// reads it, and a tab from before a deploy reads only Flight.
	const response = await fetch(url, {
		...init,
		headers: { ...init.headers, accept: PAYLOAD_ACCEPT },
		redirect: "manual",
		cache: "no-store",
	});
	// Why a 401 reads its body: only ebi's server sends a payload type, so a 401 with one is an action's
	// error to show, and a 401 with another type, such as auth middleware's, loads the document. Why
	// the 204, 205, and 304: they have no body, whatever their type says.
	const payload = [204, 205, 304].includes(response.status)
		? undefined
		: readPayload(response, decoder.fetchPayload);
	if (payload == null) {
		void response.body?.cancel();
		throw new NoPayloadError(response.status);
	}
	if (response.status === 401) {
		dropSignedOut(init.signal);
	}
	return payload;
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
/**
 * The load of a client route's module. `settled` is the same load with `null` for a module that
 * failed to load, for a reader that must not throw.
 */
type ModuleLoad = ReadablePromise<ClientModule> & { settled: Promise<ClientModule | null> };
const clientModules = new Map<string, ModuleLoad>();

// oxlint-disable-next-line typescript/promise-function-async -- `use()` needs the same promise on each call, and an async function would wrap it in a new one.
function loadClient(id: string): Promise<ClientModule> & Pick<ModuleLoad, "settled"> {
	const cached = clientModules.get(id);
	if (cached != null) {
		return cached;
	}
	const importModule = routesById.get(id)?.client;
	if (typeof importModule !== "function") {
		throw new EbiError({ code: "EBI_CLIENT_MODULE_MISSING", detail: `route \`${id}\`` });
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `import()` in the route table loses the module type; the default export is the page component.
	const loaded = importModule() as ModuleLoad;
	loaded.settled = loaded.then(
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

/**
 * The router's API and the page on screen. Its value changes with each navigation, so React shows
 * one page in each tree, and a component that mounts during a navigation reads the page on screen.
 */
const RouterContext = createContext<RouterApi | null>(null);

/** The depth of each outlet. Why one object for each depth: a segment reads the page from `RouterContext`, and its outlet needs no new value. */
const outletDepths: { depth: number }[] = [];
function outletAt(depth: number, reader?: number): { depth: number; reader?: number } {
	if (EBI_DYNAMIC_ROUTES && reader != null) {
		return closedAt(depth, reader);
	}
	return (outletDepths[depth] ??= { depth });
}
const closedOutlets = new Map<string, { depth: number; reader: number }>();
/**
 * The outlet of a boundary: past the last segment, as a boundary has no child route. Why `reader`,
 * the depth of the boundary's route plus one: the data hooks read it, not `depth`, to hide the data
 * of a hole under the boundary (see `isHidden`).
 */
function closedAt(depth: number, reader: number): { depth: number; reader: number } {
	const key = `${String(depth)} ${String(reader)}`;
	let outlet = closedOutlets.get(key);
	if (outlet == null) {
		outlet = { depth, reader };
		closedOutlets.set(key, outlet);
	}
	return outlet;
}
const OutletContext = createContext<{ depth: number; reader?: number }>(outletAt(0));
/**
 * The `context` of the `<Outlet>` that renders the route. Why apart from `OutletContext`: that one
 * holds one object for each depth. Why `null`: React Router gives the root route `null`.
 */
const OutletValueContext = createContext<unknown>(null);
/** Tells the root that a boundary shows its fallback in place of a segment. Returns its end. */
const CatchContext = createContext<
	((segments: Segment[], depth: number) => () => void) | undefined
>(undefined);

/**
 * Tells the router root that an error boundary shows its fallback in place of the segment at `depth`,
 * for as long as the fallback is on screen. Why a layout effect: React runs it again when Suspense
 * shows a hidden fallback, and its cleanup ends this one registration.
 */
function CatchMark({
	register,
	segments,
	depth,
}: {
	register: ((segments: Segment[], depth: number) => () => void) | undefined;
	segments: Segment[];
	depth: number;
}): null {
	useLayoutEffect(() => register?.(segments, depth), [register, segments, depth]);
	return null;
}

/**
 * A value that each hook keeps in its own state. `first` is the value of the document's HTML. Why
 * not the router's context: the navigation state changes urgently, so a pending indicator shows at
 * once. In the context, that update would render each island that has not hydrated again in the
 * browser. In a store, it renders only the components that read it.
 */
type Store<T> = { first: T; value: T; listeners: Set<() => void> };

function createStore<T>(value: T): Store<T> {
	return { first: value, value, listeners: new Set() };
}

/** Sets a store, and renders each component that reads it. */
function setStore<T>(store: Store<T>, next: SetStateAction<T>): void {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a store never holds a function, so a function is an updater.
	const value = typeof next === "function" ? (next as (current: T) => T)(store.value) : next;
	if (Object.is(value, store.value)) {
		return;
	}
	store.value = value;
	for (const listener of store.listeners) {
		listener();
	}
}

function subscribeToNothing(): () => void {
	return () => {};
}

/** A store's value for one component. During hydration it is the document's first value. */
function useStore<T>(store: Store<T>): T {
	const subscribe = useCallback(
		(listener: () => void) => {
			store.listeners.add(listener);
			return () => {
				store.listeners.delete(listener);
			};
		},
		[store],
	);
	return useSyncExternalStore(
		subscribe,
		() => store.value,
		() => store.first,
	);
}

/**
 * The number of mounted components that still show the document's first page after a navigation.
 * Why: a `<Navigate>` that mounts under one of them must wait, because its parent chose it with the
 * first page.
 */
const pinnedReaders = createStore(0);

/**
 * The page on screen for one component. Why the first page as the server snapshot: a Suspense
 * boundary can hydrate after a navigation commits. Its HTML holds the document's first page, so it
 * hydrates with that page, and React then renders it again with the current one (#76). With no
 * router, as for an `<Outlet />` outside one, it is `undefined`.
 */
function useViewOf(router: RouterApi | null): View | undefined {
	// Why a pin: React moves a hydrated component from the server snapshot to the current one in a
	// sync render. That render can replace an island inside it that has not hydrated, or show a
	// fallback over its content. So a component that hydrates after a navigation keeps the first
	// page, and moves to the current page in a transition.
	const pin = useRef<View | undefined>(undefined);
	const [unpinned, setUnpinned] = useState(false);
	useLayoutEffect(() => {
		if (pin.current == null || unpinned) {
			return;
		}
		setStore(pinnedReaders, (count) => count + 1);
		return () => {
			setStore(pinnedReaders, (count) => count - 1);
		};
	}, [unpinned]);
	useEffect(() => {
		if (pin.current != null && !unpinned) {
			startTransition(() => {
				setUnpinned(true);
			});
		}
	}, [unpinned]);
	return useSyncExternalStore(
		subscribeToNothing,
		() => (unpinned ? undefined : pin.current) ?? router?.view,
		() => {
			// React reads the server snapshot only while it hydrates this component.
			if (router != null && router.view !== router.first) {
				pin.current = router.first;
			}
			return router?.first;
		},
	);
}

/** The params of a layout: a layout has no path, so it has none. */
const NO_PARAMS: Params = Object.freeze({});

/**
 * On the server, asks the browser for the files of a route that renders, with the document's HTML,
 * and returns the route's stylesheets for the segment to render. The ssr entry gives it. Why a
 * context: only the server has the list of the client build's files, and that list changes with
 * each build, so no client chunk can hold it. The browser renders no stylesheet here: React keeps
 * the server's, which are in the head.
 */
export const PreloadContext = createContext<((routeId: string) => ReactNode) | undefined>(
	undefined,
);

function usePreload(routeId: string): ReactNode {
	return useContext(PreloadContext)?.(routeId);
}

/**
 * Asks for the module of each client route from `depth` down to the first server route. Why: a
 * page's module else loads only after its layout's, one round trip for each level. Why not past a
 * server route, and not from the router root: only the render of a server layout tells whether it
 * has an outlet.
 */
function loadBelow(segments: readonly Segment[], depth: number): void {
	const segment = segments[depth];
	if (segment != null && typeof routesById.get(segment.id)?.client === "function") {
		void loadClient(segment.id);
		loadBelow(segments, depth + 1);
	}
}

/** A client route: its code runs in the browser, so navigating to it needs no server payload. */
function ClientRoute({
	id,
	params,
	failure,
}: {
	id: string;
	params: Params;
	/** The error of the route's `prefetch` for the document, if it threw. */
	failure: { error: unknown } | undefined;
}): ReactNode {
	const { segments } = useView();
	// The outlet under the route's segment is one deeper.
	const outlet = useContext(OutletContext);
	// Why before the wait for this route's own module: the modules then load together.
	loadBelow(segments, outlet.depth);
	const module = use(loadClient(id));
	// Why: the root drops the head tags of a route that its boundary replaces.
	const register = useContext(CatchContext);
	// Why here: the route's own error boundary, below, must get the error.
	const page =
		failure == null ? <module.default params={params} /> : <Thrown error={failure.error} />;
	if (module.ErrorBoundary == null) {
		return page;
	}
	return (
		// Why past the last segment: the boundary's fallback has no child route, as the fallback of a
		// server route's boundary has none (see the segment component).
		<OutletContext value={outletAt(segments.length)}>
			<RouteErrorBoundary
				fallback={module.ErrorBoundary}
				// Why the segments: each commit, such as a navigation or a revalidation, makes a new
				// list, so a retry at the same URL renders the route again.
				resetKey={segments}
				mark={<CatchMark register={register} segments={segments} depth={outlet.depth - 1} />}
			>
				<OutletContext value={outlet}>{page}</OutletContext>
			</RouteErrorBoundary>
		</OutletContext>
	);
}

/**
 * The queries that a `BuiltPage` document sends: one list for each id of `queried`. JSON holds the
 * lists, and Flight data holds a promise of each.
 */
export type SentLists = readonly (QueryEntry[] | Promise<QueryEntry[]>)[];

/**
 * The payload of a document that takes its layouts from the build's document (see `BuiltPage`).
 * Why here: the server and the browser must build the same segment for the page.
 */
export function builtPayload({
	built,
	page,
	lists,
}: {
	/** The build's document. Its last segment is the page of the build. */
	built: Payload;
	page: BuiltPage;
	/** What the document sends for `page.queried`. */
	lists: Promise<SentLists> | null;
}): Payload {
	const { leaf, key, url, heads, queried = [] } = page;
	const layouts = built.segments.slice(0, -1);
	if (heads != null) {
		// Why a write to the segment: this document alone holds the decoded value.
		for (const [depth, layout] of layouts.entries()) {
			layout.head = heads[depth] ?? undefined;
		}
	}
	return {
		...built,
		segments: [...layouts, { id: leaf.id, key, element: null }],
		leaf,
		url,
		queries:
			lists == null
				? null
				: queried.map((id, index) => {
						// Why no async function: it adds a promise, and `then` takes the list or its promise.
						// oxlint-disable-next-line typescript/promise-function-async -- see above.
						const own: RouteQueries = { id, entries: lists.then((sent) => sent[index] ?? []) };
						// Why now: the route reads the promise in its render, and a rejection with no
						// handler until then stops Node.
						void settledOf(own);
						return own;
					}),
	};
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

/**
 * The scroll offset of each history entry when the visitor left it, by the entry's index in the
 * tab's history. Why the index: each visit has its own, also two visits to one fragment, and a push
 * after back reuses the indexes of the entries that the browser dropped, so the map stays as small
 * as the history.
 */
let scrollOffsets: Map<number, readonly [number, number]> | null = null;
/** The keys that scroll the page, so a scroll that waits for a hole must give way to them. */
const SCROLL_KEYS = new Set([" ", "ArrowDown", "ArrowUp", "End", "Home", "PageDown", "PageUp"]);
/** Why 50: Chrome keeps 50 history entries in a tab. */
const SCROLL_ENTRIES_MAX = 50;
/** Why a key in session storage: a reload, and a return from another document, start a new map. */
const SCROLL_STORAGE_KEY = "ebi:scroll";
/** The index of the history entry that `history.state` names. */
let currentIndex = 0;
/**
 * The page on screen, as one value: its history entry, the state that React committed, and whether
 * its segments are the current page of the entry (see `shownIsCurrent`). Why not `currentEntry`: a
 * navigation moves to its entry before React commits its page, and on back `location` already shows
 * the next URL. Why the entry apart from `state.at`: a move to a fragment of the page changes the
 * entry with no new state. Why one value: a canceled navigation restores each part of it, in
 * `cancelPending` (#105).
 */
let onScreen: Shown & { readonly state?: State | undefined; readonly current: boolean } = {
	entry: 0,
	index: 0,
	key: "",
	href: "",
	current: true,
};
/**
 * How the commit of `path` scrolls. Why kept past one commit: a PPR page can be too short for its
 * offset, or lack its fragment, until a hole fills. Input from the visitor drops it.
 */
let pendingScroll: { path: string; index: number; mode: ScrollMode } | null = null;
/**
 * `restore` goes to the entry's saved offset, `reset` to the fragment or the top, and `keep` leaves
 * the offset where it is.
 */
type ScrollMode = "restore" | "reset" | "keep";

/** Back and forward restore. Else a navigation resets, unless it asks to keep the offset. */
function scrollMode({ pop, keep }: { pop: boolean; keep: boolean | undefined }): ScrollMode {
	if (pop) {
		return "restore";
	}
	return keep === true ? "keep" : "reset";
}

/** Watches the page grow while a scroll waits, such as for a hole. Why one: it exists only then. */
let scrollWatch: ResizeObserver | null = null;

/**
 * Scrolls for the committed page, now or each time the page grows. Why only the committed page: a
 * navigation that has not committed scrolls in its own commit.
 */
function startScroll(next: NonNullable<typeof pendingScroll>): void {
	endScroll();
	pendingScroll = next;
}

/**
 * Ends the scroll that waits, and its watcher. Why at the start of a navigation too: a hole of the
 * page that the visitor leaves must not scroll it, and a navigation that keeps the offset keeps that.
 */
function endScroll(): void {
	scrollWatch?.disconnect();
	scrollWatch = null;
	pendingScroll = null;
}

/** The scroll that the page on screen still owes. A navigation on its way owns any other. */
function owedScroll(): typeof pendingScroll {
	return pendingScroll?.index === onScreen.index ? pendingScroll : null;
}

/** The paths of the view transition on its way: the page it leaves and the page it shows. */
type Moving = { from: string; to: string };
const transitionPaths = createStore<Moving | null>(null);
/** The view transitions that wait for navigation `id`, or a newer one, to commit or end. */
const transitionWaiters: { id: number; resolve: () => void }[] = [];

function settleScroll(): void {
	const waiting = owedScroll();
	if (waiting != null && applyScroll(waiting)) {
		pendingScroll = null;
	}
	if (waiting == null || pendingScroll == null) {
		scrollWatch?.disconnect();
		scrollWatch = null;
	} else if (scrollWatch == null) {
		scrollWatch = new ResizeObserver(settleScroll);
		scrollWatch.observe(document.body);
	}
}

function offsets(): Map<number, readonly [number, number]> {
	if (scrollOffsets == null) {
		scrollOffsets = new Map();
		try {
			// Why flat: `[index, x, y, index, x, y, …]` is the smallest form to write and to check.
			// Why the top frame only: a same-origin frame shares the storage and has its own history.
			const saved =
				globalThis.top === globalThis.self ? sessionStorage.getItem(SCROLL_STORAGE_KEY) : null;
			const stored: unknown = JSON.parse(saved ?? "[]");
			const numbers: number[] = Array.isArray(stored)
				? stored.filter((value): value is number => typeof value === "number")
				: [];
			for (let at = 0; at + 2 < numbers.length; at += 3) {
				scrollOffsets.set(numbers[at] ?? 0, [numbers[at + 1] ?? 0, numbers[at + 2] ?? 0]);
			}
		} catch {
			// Why: storage can be off or full. Restoration then lasts for this document only.
		}
	}
	return scrollOffsets;
}

/** Saves the scroll offset of the entry on screen. The least recent offset goes past the cap. */
function saveScroll(): void {
	const map = offsets();
	const { index } = onScreen;
	map.delete(index);
	map.set(index, [globalThis.scrollX, globalThis.scrollY]);
	if (map.size > SCROLL_ENTRIES_MAX) {
		map.delete(map.keys().next().value ?? 0);
	}
}

/**
 * Scrolls the entry on screen as the browser does for a document: back and forward restore the saved
 * offset, and else the page goes to the fragment's element, or to the top. Returns false when the
 * page cannot show the offset or the element yet. Why instant: a CSS `scroll-behavior: smooth`
 * would start an animation from the old page's offset.
 */
function applyScroll({ mode, index }: { mode: ScrollMode; index: number }): boolean {
	const saved = mode === "restore" ? offsets().get(index) : undefined;
	if (saved != null) {
		globalThis.scrollTo({ left: saved[0], top: saved[1], behavior: "instant" });
		return (
			Math.abs(globalThis.scrollX - saved[0]) < 1 && Math.abs(globalThis.scrollY - saved[1]) < 1
		);
	}
	const found = fragmentTarget(location.hash);
	// Why: the hidden prefetched page can hold an element with the same id, and it has no box.
	const target = found != null && found.getClientRects().length > 0 ? found : null;
	// Why the fragment first: React Router also goes to the fragment's element on a navigation that keeps
	// the offset. With no element, keep waits for nothing.
	if (target == null && mode === "keep") {
		return true;
	}
	if (target == null) {
		globalThis.scrollTo({ left: 0, top: 0, behavior: "instant" });
		// Why `#top`: HTML sends it to the top of the page when no element has that id.
		return location.hash.length < 2 || location.hash.toLowerCase() === "#top";
	}
	target.scrollIntoView({ behavior: "instant" });
	return true;
}

/** The live region that names each new page. */
let announcer: HTMLElement | undefined;
/**
 * The pathname of the page that committed last. Why not the one read out last: a page can commit
 * and go before it is read out, such as back from a shell whose holes did not fill.
 */
let shownPath = isBrowser ? location.pathname : "";
/**
 * The committed page that is not read out yet. Why an object: a task reads out only the commit that
 * scheduled it, also when a later commit has the same pathname.
 */
let unspoken: { path: string } | undefined;

/**
 * Adds the empty live region. Why before the first navigation: Chrome with NVDA and Safari with
 * VoiceOver skip the text of a region that comes into the page with its text, so it must be in the
 * page first. Why after hydration: the server HTML and the first paint stay as they are.
 */
function addAnnouncer(): HTMLElement {
	// Why connected: a page that sets the body's HTML, as with `dangerouslySetInnerHTML`, drops it.
	if (announcer?.isConnected !== true) {
		announcer = document.createElement("div");
		announcer.ariaLive = "assertive";
		announcer.ariaAtomic = "true";
		// Why the CSSOM: a CSP with no `unsafe-inline` blocks a style attribute, not this. Why fixed
		// and clipped to nothing: the region takes no space, no scroll, and no pointer, and it keeps its
		// full width, so a screen reader reads its words together.
		announcer.style.cssText = "position:fixed;clip-path:inset(50%)";
		document.body.append(announcer);
	}
	return announcer;
}

/**
 * Does for a committed page what a document load does for a screen reader: a navigation that resets
 * the scroll starts the next Tab at the top of the page, and `speak` reads out a new pathname.
 */
function announce(href: string, mode: ScrollMode | undefined): void {
	// Why read first: the focus below runs blur handlers, and one can start the next navigation. Why
	// the absolute URL: a path such as `//team/docs` reads as a host.
	const { pathname } = new URL(href);
	const { body } = document;
	// Why a fragment keeps focus: the visitor goes to an element, not to the top. Why the tabindex:
	// `<body>` takes focus only with one, and the next Tab then starts at the first stop, such as a
	// skip link. The app's own tabindex comes back after.
	if (mode === "reset" && !location.hash) {
		const own = body.getAttribute("tabindex");
		body.tabIndex = -1;
		body.focus({ preventScroll: true });
		if (own == null) {
			body.removeAttribute("tabindex");
		} else {
			body.setAttribute("tabindex", own);
		}
	}
	// Why a same-path commit keeps the read: a shell's fill or a revalidation commits the page again.
	if (pathname !== shownPath) {
		shownPath = pathname;
		unspoken = { path: pathname };
	}
}

/** The element of a fragment: by id, then an `<a>` by `name`, first as written, then decoded. */
function fragmentTarget(hash: string): Element | null {
	if (hash.length < 2) {
		return null;
	}
	const raw = hash.slice(1);
	let decoded = raw;
	try {
		decoded = decodeURIComponent(raw);
	} catch {
		// Why: the browser looks only for the fragment as written when it does not decode.
	}
	for (const id of decoded === raw ? [raw] : [raw, decoded]) {
		const escaped = CSS.escape(id);
		const found =
			document.querySelector(`#${escaped}`) ?? document.querySelector(`a[name="${escaped}"]`);
		if (found != null) {
			return found;
		}
	}
	return null;
}

function indexOf(state: unknown): number | undefined {
	const value: unknown =
		typeof state === "object" && state != null ? Reflect.get(state, "idx") : undefined;
	return typeof value === "number" ? value : undefined;
}

/** A page that `fetchView` loaded: its segments, and the keys of shells whose holes need a fetch. */
/** A loader's redirect. `document`: load the target as a document, as `redirectDocument` asks. */
/** `reload`: a failed read of a page's holes, which loads the page's own document in its entry. */
type Redirect = { to: string; document: boolean; reload?: boolean };

type Loaded = Segment[] | Redirect;

/**
 * Segments from a partial (PPR) static file whose holes are still pending. Why a set on the segment:
 * a page that the visitor leaves before its fill lands keeps its shells, and back fills them.
 */
const shells = new WeakSet<Segment>();

/**
 * Reads out the committed page that `announce` left unspoken. Why a task after the commit: an error
 * boundary removes its route's head tags in a second render of the same entry. Why only with no
 * shell on screen: a hole can redirect, fail, or set the title, so the page is not final yet.
 */
function speak(segments: readonly Segment[]): void {
	const page = unspoken;
	if (page == null || segments.some((segment) => shells.has(segment))) {
		return;
	}
	// Why the check in the task: a newer page can commit first, and its own commit reads it out.
	setTimeout(() => {
		if (unspoken !== page) {
			return;
		}
		unspoken = undefined;
		const h1 = document.querySelector("h1");
		addAnnouncer().textContent =
			document.title || h1?.ariaLabel?.trim() || h1?.textContent?.trim() || page.path;
	}, 0);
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

function dropHandoff(): void {
	handoff?.abort.abort();
	clearTimeout(handoff?.timer);
	handoff = null;
}

/**
 * Drops the prefetch whose request got a 401 page, such as a loader's `data(value, { status: 401 })`,
 * when the 401 arrives. Why then and not when the page settles: a click while a module or a static
 * file still loads would take it. Why by the signal: a click that took the request cleared `handoff`,
 * so it renders the 401, and a 401 of another request leaves the prefetch.
 */
function dropSignedOut(signal: AbortSignal | null | undefined): void {
	if (signal != null && handoff?.abort.signal === signal) {
		dropHandoff();
	}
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

/** The page that a navigation waits for: the prefetch that it took, else a new fetch. */
async function waitFor(path: string, { fresh }: { fresh: boolean }): Promise<Loaded | undefined> {
	// Why no prefetch for a fresh read: it can hold data from before a mutation.
	if (fresh) {
		dropHandoff();
		navigationAbort = new AbortController();
		return fetchView(path, navigationAbort.signal, { fresh: true });
	}
	const taken = takeHandoff(path);
	navigationAbort = taken?.abort ?? new AbortController();
	return taken?.work ?? fetchView(path, navigationAbort.signal);
}

/** The count of navigations and submits that set a pending navigation state. */
let pendingOps = 0;
/** The pending operation whose commit sets the navigation state to `idle`, if any. */
let settleAt: number | null = null;
/** The operation number of each pending navigation state. */
const opOf = new WeakMap<Navigation, number>();
/** The newest navigation. Only it commits, so a slow older navigation cannot render over a newer one. */
let latestNavigation = 0;
/**
 * The newest navigation whose page React committed, or that a cancel ended. A navigation is on its
 * way while it differs from `latestNavigation`. Why at the commit: a page that suspends is not on
 * screen yet, so a revalidation of the old page must wait.
 */
let committedNavigation = 0;
/**
 * The `revalidate()` calls that wait for the navigation or submit on its way: each ends when
 * navigation `id`, or a newer one, commits or ends. A form submit's caller waits here too, as `submit`.
 */
const revalidations: { id: number; resolve: () => void; submit?: true }[] = [];
/** The fetcher reloads on their way. Why: `useRevalidator()` stays `loading` until they end. */
let reloadingFetchers = 0;
/** A mutation's navigation: its commit, or a newer one's, loads the loaded fetchers again. */
let fetchersOwedAt: number | undefined;
/**
 * The reloads that wait for a fresh read that starts after them, such as a mutation's. The next
 * navigation or submit takes them, and reads fresh.
 */
const owed: (() => void)[] = [];
/** The navigation or submit that took the owed reloads. Its commit ends them; a newer one takes them over. */
let carrier: { id: number; waiters: (() => void)[] } | undefined;
/** The navigation on its way when it is a quiet read, which a newer reload can replace. */
let quietRead: number | undefined;
/** Loads the page on screen again, fresh. The router sets it. */
let reloadShown: (() => void) | undefined;
/** The state of `useRevalidator()`: `loading` while a call waits. */
const revalidation = createStore<"idle" | "loading">("idle");
/** The router started a document load, so this page is leaving. It then prefetches nothing. */
let leaving = false;
/** The writes on their way: a form submit sends after them, so its answer is the newest. */
const writes = new Set<Promise<undefined>>();

/** Adds a write on its way. Call the result once its answer asked for its reload. */
function startWrite(): () => void {
	const { promise, resolve } = Promise.withResolvers<undefined>();
	writes.add(promise);
	return () => {
		writes.delete(promise);
		resolve(undefined);
	};
}

/**
 * Gives the owed reloads to navigation `id`, which then reads fresh. Returns whether it took any. Why
 * also a carrier's: a newer navigation replaces the read that carried them.
 */
function carry(id: number): boolean {
	if (owed.length === 0 && carrier == null) {
		return false;
	}
	carrier = { id, waiters: [...(carrier?.waiters ?? []), ...owed.splice(0)] };
	return true;
}

/**
 * Starts navigation `id`: it takes the owed reloads, and then reads fresh. Returns whether it reads
 * fresh. One that is not quiet ends the scroll of the navigation before it.
 */
function startNavigation(
	id: number,
	{ quiet, fresh }: { quiet: boolean; fresh: boolean },
): boolean {
	quietRead = quiet ? id : undefined;
	if (!quiet) {
		endScroll();
	}
	// Why: an owed reload, such as a mutation's, needs a read that starts after it.
	return carry(id) || fresh;
}

/** Ends the reloads that a commit of navigation `id` carried. */
function commitCarried(id: number): void {
	if (carrier == null || id < carrier.id) {
		return;
	}
	const { waiters } = carrier;
	carrier = undefined;
	for (const resolve of waiters) {
		resolve();
	}
}

/** Starts the owed reloads once no navigation is on its way. */
function drainOwed(): void {
	if (owed.length > 0 && carrier == null && !leaving && latestNavigation === committedNavigation) {
		reloadShown?.();
	}
}

/**
 * Marks navigation `id` as committed or ended, and ends each revalidation that it covers. A carrier
 * that ended with no commit gives its reloads back, and they start once the router is idle.
 */
function settleNavigation(id: number): void {
	committedNavigation = Math.max(committedNavigation, id);
	for (const waiter of transitionWaiters.filter((each) => each.id <= committedNavigation)) {
		transitionWaiters.splice(transitionWaiters.indexOf(waiter), 1);
		waiter.resolve();
	}
	const done = revalidations.filter((waiter) => waiter.id <= committedNavigation);
	for (const waiter of done) {
		revalidations.splice(revalidations.indexOf(waiter), 1);
		waiter.resolve();
	}
	if (carrier != null && carrier.id <= committedNavigation) {
		owed.unshift(...carrier.waiters);
		carrier = undefined;
	}
	// Why a microtask: a cancel calls this before it aborts the request on its way.
	if (owed.length > 0) {
		queueMicrotask(drainOwed);
	}
	syncRevalidation();
}

/**
 * Runs `update`, which commits the page of navigation `id`, in a React transition. When the browser
 * has view transitions and the visitor does not prefer reduced motion, it runs in one.
 *
 * Why the callback waits for the commit: the browser takes the new snapshot when the callback's
 * promise ends, so the page must be in the DOM then. A page that suspends keeps the old snapshot on
 * screen until it commits, as with no view transition. Why not `flushSync`: it shows a fallback for
 * a page that suspends, and it brings `react-dom`'s index into the router chunk, 1.3 KB gzip. The
 * store's render is sync, so React runs it in a microtask, before the browser takes the old snapshot.
 */
function commitIn(id: number, next: Moving | null, update: () => void): void {
	if (
		next == null ||
		typeof document.startViewTransition !== "function" ||
		matchMedia("(prefers-reduced-motion: reduce)").matches
	) {
		startTransition(update);
		return;
	}
	setStore(transitionPaths, next);
	const transition = document.startViewTransition(async () => {
		startTransition(update);
		// Why the check: the browser calls this in a later frame, and the navigation can end before
		// then, such as on back. Nothing resolves a waiter of a navigation that ended already, so the
		// page would draw no frame until the browser's own limit of 4 s.
		if (id > committedNavigation) {
			await new Promise<void>((resolve) => {
				transitionWaiters.push({ id, resolve });
			});
		}
	});
	const clear = (): void => {
		setStore(transitionPaths, (current) => (current === next ? null : current));
	};
	// Why the handlers: a newer view transition, a hidden tab, or a repeated name skips this one.
	// Then `ready` and `finished` reject, and the page still shows, with no animation.
	transition.ready.catch(() => {});
	transition.finished.then(clear, clear);
}

/** Sets `useRevalidator()`'s state from the reloads that wait. */
function syncRevalidation(): void {
	const waiting =
		revalidations.some((waiter) => waiter.submit == null) ||
		owed.length > 0 ||
		carrier != null ||
		reloadingFetchers > 0;
	setStore(revalidation, waiting ? "loading" : "idle");
}

/** The navigation that waits for its page's read, if one does. */
let readingNavigation: number | undefined;
/**
 * Set when a document redirect leaves a page that back or forward showed. Why: that page's entry
 * stays in history, and its next document restores the saved offset only with manual restoration.
 */
let keepManualScroll = false;

/** Waits for the page's read of navigation `id`, which is the reading navigation until it answers. */
async function readFor(
	id: number,
	path: string,
	options: { fresh: boolean },
): ReturnType<typeof waitFor> {
	readingNavigation = id;
	try {
		return await waitFor(path, options);
	} finally {
		if (readingNavigation === id) {
			readingNavigation = undefined;
		}
	}
}
/** The pending navigation that adds a history entry, if any. A dev refresh goes there again. */
let pendingNavigation: { href: string; options: NavigateOptions } | null = null;

/**
 * Loads a URL as a document, such as a login page, and ends the pending client navigation. With
 * `replace`, the document replaces the current history entry, as the navigation that started it does.
 */
export function loadDocument(href: string, { replace = false }: { replace?: boolean } = {}): void {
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
	pendingNavigation = null;
	// Why: the page stays until the next one answers, and an intent timer, such as from the click's
	// focus, must not fetch again in that time.
	leaving = true;
	if (!replace) {
		location.assign(target.href);
		return;
	}
	location.replace(target.href);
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
		loadDocument(target.href, { replace });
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

/** Where the static segment files are. The document's payload sets it. */
let segmentDirectory = "";

async function fetchStatic(key: string, signal: AbortSignal | undefined): Promise<Segment | null> {
	// Why `manual`: a prefetch must not follow auth middleware's redirect to a login page.
	const response = await fetch(segmentFile(key, { directory: segmentDirectory }), {
		redirect: "manual",
		signal: signal ?? null,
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
	const at = path.indexOf("?");
	const pathname = at === -1 ? path : path.slice(0, at);
	// Why the raw search: a loader reads the same `url.search` as on a document load.
	const search = at === -1 ? "" : path.slice(at + 1);
	// The page's own search must not hold the param: the server answers its document with a 400.
	// A path that ends in `/_ebi` is a payload URL, also when a splat matches it, so the document
	// load shows what the server answers there.
	if (pathname.endsWith(`/${PAYLOAD_SEGMENT}`) || new URLSearchParams(search).has(PAYLOAD_KEY)) {
		return { to: location.origin + path, document: true };
	}
	const query = [
		...(search === "" ? [] : [search]),
		...keys.map((key) => `${PAYLOAD_KEY}=${encodeURIComponent(key)}`),
	].join("&");
	// Why the page's own path: a cookie with a `Path` under it, such as `Path=/password`, reaches
	// the request. Why `/_ebi` after a trailing slash too: `/blog/` and `/blog` can be two pages,
	// so the server gets the page's path back as it is. Why the origin: a path that starts with
	// `//` would name a host.
	const base = pathname === "/" ? "" : pathname;
	const url = `${location.origin}${base}/${PAYLOAD_SEGMENT}?${query}`;
	const sentAt = generation;
	const payload = await fetchPayload(url, { signal: signal ?? null });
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

/**
 * A client route's segment: the browser renders it from its module, with no payload. It has no
 * element: the segment component renders `ClientRoute` for it.
 */
function clientSegment(match: Match): Segment {
	return { id: match.route.id, key: match.key, element: null };
}

/**
 * A segment that needs no fetch: a client route's segment, or a layout on screen. Why only layouts:
 * a server page's data can change, so a navigation fetches it.
 */
function reuse(
	match: Match,
	leaf: Match | undefined,
	{ fresh = false }: { fresh?: boolean } = {},
): Segment | undefined {
	if (match.route.client != null) {
		return clientSegment(match);
	}
	return match === leaf || fresh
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
/** The page with each client segment on screen in place of a new one for the same route. */
function keepClients(segments: Segment[]): Segment[] {
	return segments.map(
		(segment) =>
			(routesById.get(segment.id)?.client == null
				? undefined
				: shown.find((kept) => slot(kept) === slot(segment))) ?? segment,
	);
}

/** A segment's place in a page. Why the route id too: a layout id can equal a page's key, as `page@/path`. */
function slot({ id, key }: { id: string; key: string }): string {
	return `${id} ${key}`;
}

/**
 * With `fresh`, after a mutation, each server segment loads from the server: no layout on screen and
 * no static file, which holds the data of the build.
 */
async function fetchView(
	path: string,
	signal?: AbortSignal,
	{ fresh = false }: { fresh?: boolean } = {},
): Promise<Loaded | undefined> {
	const matches = findMatches(path);
	const leaf = matches?.at(-1);
	// A resource has no segment, so a prefetch of it does nothing.
	if (matches == null || leaf == null || leaf.route.kind === "resource") {
		return undefined;
	}
	// A prerendered page's layouts have static files; so does the page itself when it has no params.
	const hasFile = (match: Match): boolean =>
		!fresh &&
		leaf.route.prerender === true &&
		// Why: a `dynamic` route renders for each request, so the build wrote no file for it.
		(!EBI_DYNAMIC_ROUTES || match.route.dynamic !== true) &&
		(match !== leaf || (Object.keys(leaf.params).length === 0 && !match.key.includes("?")));
	const modules: Promise<ClientModule>[] = [];
	const found = new Map<string, Segment>();
	const files: Promise<null>[] = [];
	// The keys with no file, and then the keys whose file the build did not write.
	const dynamicKeys: string[] = [];
	for (const match of matches) {
		const reused = reuse(match, leaf, { fresh });
		if (match.route.client != null) {
			modules.push(loadClient(match.route.id));
		}
		if (reused != null) {
			found.set(slot({ id: match.route.id, key: match.key }), reused);
		} else if (hasFile(match)) {
			files.push(
				fetchStatic(match.key, signal).then((file) => {
					if (file == null) {
						dynamicKeys.push(match.key);
					} else {
						found.set(slot({ id: match.route.id, key: match.key }), file);
					}
					return null;
				}),
			);
		} else {
			dynamicKeys.push(match.key);
		}
	}
	// Why before the files: a `dynamic` segment needs the server, so its request starts with them.
	// Why only with a `dynamic` route: an app with none ships no code for it.
	const early = EBI_DYNAMIC_ROUTES ? fetchEarly(path, dynamicKeys, signal) : undefined;
	await Promise.all(files);
	const redirect = EBI_DYNAMIC_ROUTES ? await takeEarly(found, early, dynamicKeys) : undefined;
	if (redirect != null) {
		return redirect;
	}
	if (dynamicKeys.length > 0) {
		const fetched = await fetchDynamic(path, dynamicKeys, signal);
		if (!Array.isArray(fetched)) {
			return fetched;
		}
		for (const segment of fetched) {
			found.set(slot(segment), segment);
		}
	}
	await Promise.all(modules);
	const segments = matches.map((match) => found.get(slot({ id: match.route.id, key: match.key })));
	return segments.every((segment) => segment != null) ? segments : undefined;
}

/** Starts the request for `keys` and empties them, so a later request does not repeat them. */
function fetchEarly(
	path: string,
	keys: string[],
	signal: AbortSignal | undefined,
): { keys: string[]; fetching: Promise<Loaded> } | undefined {
	if (keys.length === 0) {
		return undefined;
	}
	const taken = keys.splice(0);
	const fetching = fetchDynamic(path, taken, signal);
	fetching.catch(ignore);
	return { keys: taken, fetching };
}

/**
 * Puts the early request's segments in `found`, or gives back the redirect that a loader threw. Why
 * not after a missed file: then `missed` gets the early keys back, and one request runs the loaders
 * in their order, so an outer route's redirect wins, as on a document load.
 */
async function takeEarly(
	found: Map<string, Segment>,
	early: { keys: string[]; fetching: Promise<Loaded> } | undefined,
	missed: string[],
): Promise<Redirect | undefined> {
	if (early == null) {
		return undefined;
	}
	if (missed.length > 0) {
		missed.push(...early.keys);
		return undefined;
	}
	const fetched = await early.fetching;
	if (!Array.isArray(fetched)) {
		return fetched;
	}
	for (const segment of fetched) {
		found.set(slot(segment), segment);
	}
	return undefined;
}

/** Starts the one prefetch. A prefetch of the page that it already holds does nothing. */
function startHandoff(path: string): void {
	if (handoff?.path === path) {
		return;
	}
	dropHandoff();
	const abort = new AbortController();
	const held: NonNullable<typeof handoff> = {
		path,
		abort,
		// A failed prefetch leaves the click to try again, so it ignores the error.
		work: fetchView(path, abort.signal).catch(() => undefined),
		// Why from the start: the limit is on the age of the data, and a fetch takes far less time.
		timer: setTimeout(dropHandoff, HANDOFF_MS),
	};
	void held.work.then((loaded) => {
		// Why drop a redirect or a failure, such as a 401: the session can change before the click, so
		// the click asks the server again. A click that already took the request still gets its answer.
		if (Array.isArray(loaded)) {
			held.done = loaded;
		} else if (handoff === held) {
			dropHandoff();
		}
		return null;
	});
	handoff = held;
}

/**
 * False when the page on screen may not be the current page of its entry: after an action, or while a
 * back or forward waits for its redirect target. A navigation that commits its page sets it again.
 */
let shownIsCurrent = true;

/**
 * Forgets each kept page and the prefetch after an action. Why: the action changed data that they
 * show, so back and a click must fetch again.
 */
function forgetPages(): void {
	keptPages.clear();
	dropHandoff();
	shownIsCurrent = false;
	// Why the page too: a navigation on its way sets `shownIsCurrent` for its own segments, and a
	// cancel of it must not make the page on screen current again.
	onScreen = { ...onScreen, current: false };
}

/**
 * The page with the segments of an action's answer in place of their old ones. Why by key: a client
 * route's segment has no payload, so the answer holds only the server segments.
 */
function withFresh(segments: readonly Segment[], fresh: readonly Segment[]): Segment[] {
	// Why the id too: a layout id can equal a client page's key, as `page@/path`.
	return segments.map(
		(segment) => fresh.find(({ key, id }) => key === segment.key && id === segment.id) ?? segment,
	);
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

/** Whether `href` has the path and query of the URL in the address bar. */
function samePage(href: string): boolean {
	const target = new URL(href, location.href);
	return (
		target.origin === location.origin &&
		target.pathname + target.search === location.pathname + location.search
	);
}

/**
 * Moves to the history entry of a committed navigation. Back and forward take the entry's kept page
 * out, since the page is on screen again.
 */
function moveEntry({
	pop,
	replace,
	href,
	fragment = false,
}: {
	pop: boolean;
	replace: boolean;
	href: string;
	/** A move to a fragment of the page on screen: the entry keeps the page id. */
	fragment?: boolean;
}): void {
	// Why manual: the browser restores the offset before the router renders the entry's page, so the
	// router restores it after the commit.
	history.scrollRestoration = "manual";
	if (replace) {
		// Why a new id for each full replace, also of the same URL: a fragment entry of the page before
		// it keeps the old id, and a prompt for the page before it must end.
		if (!fragment) {
			currentEntry = nextEntry++;
		}
		history.replaceState({ ebi: currentEntry, idx: currentIndex }, "", href);
		return;
	}
	// Why not a page with an error: back must try it again.
	if (shownIsCurrent && !shown.some((segment) => segment.error != null)) {
		keepShown();
	}
	if (pop) {
		currentEntry = entryOf(history.state) ?? nextEntry++;
		keptPages.delete(currentEntry);
		return;
	}
	// Why the page on screen: a push before the last one committed leaves no page of its own.
	saveScroll();
	// Why the same id for a new fragment of the page on screen: back to the entry before it stays on the page.
	if (!fragment) {
		currentEntry = nextEntry++;
	}
	currentIndex += 1;
	// Why: a push after back reuses the index of an entry that the browser dropped.
	offsets().delete(currentIndex);
	history.pushState({ ebi: currentEntry, idx: currentIndex }, "", href);
}

/**
 * Readies the history for a redirect that a navigation gets before its commit. On back or forward,
 * the target goes after the entry that the visitor went to, so that entry must be the current one
 * first. A push leaves the entry on screen as it is. Then the target is pushed, as in React Router.
 */
function enterRedirect({ pop }: { pop: boolean }): void {
	if (pop) {
		moveEntry({ pop, replace: false, href: location.href });
		// Why: the entry has no page of its own until the target commits, so a push before then must not
		// keep the page on screen for it.
		shownIsCurrent = false;
	}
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

/**
 * Loads each route's `prefetch` chunk once the browser is idle after hydration. Why: a click with no
 * hover runs `prefetch` at once, so the page's data request does not wait for its chunk. Why not
 * before hydration: the server sent the page's data, and the chunks can hold a large API client.
 * The build gives each moved `prefetch` an `__ebiLoad` function.
 */
function loadPrefetchChunks(): void {
	for (const route of walkRoutes(routes)) {
		const prefetch: unknown = Reflect.get(route, "prefetch");
		const load: unknown =
			typeof prefetch === "function" ? Reflect.get(prefetch, "__ebiLoad") : undefined;
		if (isLoader(load)) {
			load().catch(ignore);
		}
	}
}

function isLoader(value: unknown): value is () => Promise<unknown> {
	return typeof value === "function";
}

/**
 * Asks for the module of each client route of a navigation. Why at the click and not only in
 * `ClientRoute`: the render of a navigation starts in a later task, after the frame of the click,
 * so the module's request would start about 10 ms late.
 */
function loadClients(matches: readonly Match[]): void {
	for (const match of matches) {
		const { id } = match.route;
		if (typeof match.route.client === "function") {
			// Why: a module that failed to load, such as during a deploy, loads again at the next
			// navigation. Why not in `loadClient`: React calls it in each render of the route, and a
			// module that fails each time would then load without end.
			if (clientModules.get(id)?.status === "rejected") {
				clientModules.delete(id);
			}
			void loadClient(id).catch(ignore);
		}
	}
}

/**
 * Runs the `prefetch` of each route of `path`. Returns false when a `prefetch` started a navigation
 * in its own call, such as a query function that redirects. That navigation is the newest, so the
 * caller must stop before it loads a module or changes the history.
 */
function prefetchQueries(path: string, client: QueryClient): boolean {
	const before = latestNavigation;
	const query = path.includes("?") ? path.slice(path.indexOf("?")) : "";
	for (const match of findMatches(path) ?? []) {
		const search = searchOrNull(match.route, query);
		// Invalid search params: the page itself reports them, so the prefetch skips the route.
		if (search == null) {
			break;
		}
		// Why the handler: an async `prefetch` can reject, and the page then fetches its own queries.
		void Promise.resolve(
			match.route.prefetch?.({
				params: match.params,
				search,
				prefetch: (options) => {
					warm(client, options);
				},
			}),
		).catch(ignore);
	}
	return before === latestNavigation;
}

// ---------- router ----------

type Navigation = {
	state: "idle" | "loading" | "submitting";
	formAction?: string;
	location?: string;
};
/** The one `idle` state. Why one object: an effect keyed on the navigation runs once for each settle. */
const IDLE: Navigation = Object.freeze({ state: "idle" });
/** Router-only options. `fresh`: a mutation changed the data, so each server segment loads again. */
type InternalOptions = NavigateOptions & { fresh?: boolean };
type NavigateOptions = {
	replace?: boolean;
	/** Keep the scroll offset, such as for a tab or a filter that changes the URL of the page on screen. */
	preventScrollReset?: boolean | undefined;
	/**
	 * Show the new page in a view transition of the document. With no `document.startViewTransition`,
	 * or when the visitor prefers reduced motion, the page shows with no animation.
	 */
	viewTransition?: boolean | undefined;
};
type State = {
	url: string;
	segments: Segment[];
	leaf: Payload["leaf"];
	queries?: Payload["queries"];
	/** The history entry that shows this state. Why in the state: the entry is on screen only when React commits it. */
	at: Shown;
	/** The pending operation that this state settles, if any. Its render reads `idle` (#98). */
	settles?: number | undefined;
	/** The navigation or submit that committed this state. */
	nav?: number | undefined;
};
/** A history entry: the router's page id, the Navigation API key, and the URL. */
type Shown = { entry: number; index: number; key: string; href: string };

/** The current history entry. Why the check: the server has no `navigation`. */
function entryNow(): Shown {
	const key = "navigation" in globalThis ? globalThis.navigation.currentEntry?.key : undefined;
	return { entry: currentEntry, index: currentIndex, key: key ?? "", href: location.href };
}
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
	// Why the instances: a revalidation can replace the shells, and its data is newer than the fill.
	const pending = (): boolean =>
		shown.some((segment) => shells.has(segment) && page.includes(segment));
	let filled: Loaded;
	try {
		filled = await fetchDynamic(path, keys);
	} catch {
		if (!pending()) {
			return undefined;
		}
		// Why the origin: a path that starts with `//` would name a host.
		return { to: location.origin + path, document: true, reload: true };
	}
	if (!pending()) {
		return undefined;
	}
	if (!Array.isArray(filled)) {
		return filled;
	}
	startTransition(() => {
		setState((current) => {
			if (current.url !== path) {
				return current;
			}
			const segments = current.segments.map((segment) =>
				shells.has(segment) && page.includes(segment)
					? (filled.find((next) => next.key === segment.key) ?? segment)
					: segment,
			);
			shown = segments;
			return { ...current, segments };
		});
	});
	return undefined;
}

/** The page on screen, as the hooks read it. */
type View = Omit<State, "url" | "at"> & {
	url: URL;
	location: Location;
	/** Where the page's route error renders, if it has one. */
	plan: ErrorPlan | undefined;
};

type RouterApi = {
	view: View;
	/** The view of the document's HTML. It never changes. */
	first: View;
	navigation: Store<Navigation>;
	navigate: (to: string, options?: InternalOptions) => void;
	prefetch: (to: string) => void;
	revalidate: (options?: { required?: boolean }) => Promise<void>;
};

/**
 * The wait for the late queries of a route's entries. It settles when the Query client holds the
 * result of each, its data or its error. Why by the entries: the render of a route finds the wait
 * of the entries that it reads, and each render of a document on the server decodes its own entries.
 */
const lateWaits = new WeakMap<readonly QueryEntry[], Promise<unknown>>();

/** Puts the server's query results of one route into the client, where the document's payload arrives. */
function seed(client: QueryClient, entries: readonly QueryEntry[]): void {
	// Why: React runs the router's initializer again when the root suspends before its first commit.
	// `use` must get the same wait then, or the root suspends without end.
	if (lateWaits.has(entries)) {
		return;
	}
	const resumed: Promise<unknown>[] = [];
	for (const entry of entries) {
		if (entry.ok) {
			client.setQueryData(entry.key, entry.data, { updatedAt: entry.at });
		} else if (entry.late != null) {
			// Missed the server's time budget: resume the server's own request instead of starting another.
			// Why on the server too: the render there reads the result of the same request.
			// Why `staleTime: 0`: the app's client can hold fresh `initialData` for the key, and the server's
			// result is newer. Why `retry: false`: a retry would run this function again, which gives the same
			// failed promise, and the app's default policy must not override the query's own.
			const { late } = entry;
			resumed.push(
				client
					.query({
						queryKey: entry.key,
						queryFn: async () => late,
						staleTime: 0,
						retry: false,
						// Why: the function sends no request, and a client that is offline would never run it.
						networkMode: "always",
					})
					.catch(ignore),
			);
		}
	}
	if (resumed.length > 0) {
		lateWaits.set(entries, Promise.all(resumed));
	}
}

/** How the queries of a route ended (see `RouteQueries.settled`). */
// oxlint-disable-next-line typescript/promise-function-async -- `use` needs the one promise, and an async function returns a new one for each call.
function settledOf(own: RouteQueries): Promise<QueriesSettled> {
	// Why `Promise.resolve`: the `then` of a promise that Flight decodes returns nothing.
	own.settled ??= Promise.resolve<QueriesSettled>(own.entries).catch((error: unknown) => ({
		error,
	}));
	return own.settled;
}

/**
 * Waits for a route's streamed queries in the render of its segment. Returns the error of the
 * route's `prefetch`, if it threw. The server names each route that declares queries. In a PPR
 * shell the queries never settle, so the nearest Suspense fallback is the shell.
 * Why at the route that declares them: a layout that reads its query must not render with the data
 * of the build. Why in the segment: the hole of a PPR shell is then the segment, and a request
 * renders no more of the shell again. Why no throw: the segment renders outside the error boundary
 * of its route, and `Thrown` throws the error inside it.
 */
function awaitQueries(own: RouteQueries | undefined): { error: unknown } | undefined {
	if (own == null) {
		return undefined;
	}
	const settled = use(settledOf(own));
	if ("error" in settled) {
		return settled;
	}
	// A query missed the server's budget. The route waits for the server's request, on the server and
	// in the browser, so the two render the same result. The nearest Suspense boundary shows its
	// fallback until then. With no boundary, such as for a root layout, the document waits.
	// Why the root layout too: a component that reads the late query with no wait of its own, such
	// as with `useQuery`, would else render with no data on the server and with the data in the
	// browser, when the query answers before the browser hydrates.
	const late = lateWaits.get(settled);
	if (late != null) {
		use(late);
	}
	return undefined;
}

/** Throws the error of a route's `prefetch` in place of the route, so the route's error boundary gets it. */
function Thrown({ error }: { error: unknown }): never {
	// oxlint-disable-next-line typescript/only-throw-error -- the value that the route's `prefetch` threw.
	throw error;
}

/**
 * What a segment renders: a server route's element from the payload, or a client route from its
 * module. Why not an element in the payload for a client route: Flight decodes a document's element
 * to another component type than the router's own, so a client layout would lose its state at the
 * first navigation.
 */
function elementOf(
	segment: Segment,
	leaf: View["leaf"],
	failure: { error: unknown } | undefined,
): ReactNode {
	// Why the payload's element first: a server of a newer build can render a route on the server
	// that is a client route in this tab's table.
	if (segment.element != null || routesById.get(segment.id)?.client == null) {
		if (failure != null) {
			return <Thrown error={failure.error} />;
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Flight decodes the element; the core types it `unknown` because it imports no React.
		return segment.element as ReactNode;
	}
	return (
		<ClientRoute
			id={segment.id}
			params={segment.id === leaf.id ? leaf.params : NO_PARAMS}
			failure={failure}
		/>
	);
}

/**
 * The segment component. Why an object key: a minifier renames a function but keeps a property name,
 * and the function takes its name from the key. The server finds the name in a component stack.
 */
const segmentComponents = {
	EbiSegment({ depth, context }: { depth: number; context: unknown }): ReactNode {
		const view = useViewOf(useContext(RouterContext));
		// Why: an `<Outlet />` outside a router renders nothing.
		if (view == null) {
			return null;
		}
		const { segments, queries, plan } = view;
		const register = useContext(CatchContext);
		const segment = segments[depth];
		if (segment == null) {
			return null;
		}
		// Why before the wait for the queries: a PPR shell then holds the preloads of its page.
		const styles = usePreload(segment.id);
		if (plan != null && depth >= plan.depth) {
			if (depth === plan.depth) {
				return (
					<OutletValueContext value={context}>
						{/* Why past the last segment: a route's error boundary has no child route, as in React Router. */}
						<OutletContext value={outletAt(segments.length, depth + 1)}>
							{styles}
							<RenderBoundary boundary={plan.boundary} error={plan.error} />
						</OutletContext>
					</OutletValueContext>
				);
			}
			return plan.depth === -1 && depth === 0 ? <RenderDefault error={plan.error} /> : null;
		}
		const isLeaf = depth === segments.length - 1;
		const own = queries?.find((item) => item.id === segment.id);
		const failure = awaitQueries(own);
		// Why in the segment: a stylesheet keeps its place in the cascade, and an `itemProp` its
		// microdata scope. The root renders the other tags. Why the check first: most routes have no
		// such tag, and `segmentHead` reads the tags of each deeper segment.
		const head =
			segment.head?.some((descriptor) => !isDocumentTag(descriptor)) === true
				? segmentHead(
						segments.slice(0, Math.max(plan?.depth ?? segments.length, 0)).map((item) => item.head),
						depth,
					).filter((descriptor) => !isDocumentTag(descriptor))
				: [];
		const content = (
			<OutletContext
				// Why the route id on the server: the segment key has the pathname, which the build does not
				// have, and a PPR shell resumes only when the request renders the keys of the build. In the
				// browser, the segment key mounts a page again for each URL.
				key={isLeaf && isBrowser ? segment.key : segment.id}
				value={outletAt(depth + 1)}
			>
				{head.map((descriptor) =>
					// Why the place in the route's own list: a filter must not give one tag the key of another,
					// and React refuses to turn a stylesheet into another link.
					headElement(
						descriptor,
						`${tagKind(descriptor)}:${segment.head?.indexOf(descriptor) ?? 0}`,
					),
				)}
				{styles}
				{elementOf(segment, view.leaf, failure)}
			</OutletContext>
		);
		// Why the top segment too: with no route boundary, an error in the browser shows ebi's error page.
		if (segment.boundary == null && depth > 0) {
			return <OutletValueContext value={context}>{content}</OutletValueContext>;
		}
		return (
			<OutletValueContext value={context}>
				{/* Why past the last segment: the boundary's fallback has no child route, as in React Router. */}
				<OutletContext value={outletAt(segments.length, depth + 1)}>
					<RouteErrorBoundary
						// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Flight decodes the client reference to the component.
						fallback={segment.boundary as ComponentType | undefined}
						// Why the segments: each commit, such as a navigation or a dev refresh, makes a new list.
						resetKey={segments}
						mark={<CatchMark register={register} segments={segments} depth={depth} />}
					>
						{content}
					</RouteErrorBoundary>
				</OutletContext>
			</OutletValueContext>
		);
	},
};
// oxlint-disable-next-line typescript/unbound-method -- the method reads no `this`; the object only names it.
const SegmentAt = segmentComponents.EbiSegment;

/**
 * The name of each segment frame in a component stack. Why: the server renderer has no error
 * boundaries, so the server counts these frames in an error's component stack to find the segment
 * that threw. A frame can read `at EbiSegment (` or `at Object.EbiSegment (`.
 */
export const SEGMENT_FRAME = `${SegmentAt.name} (`;

/**
 * Renders the child route. `context` goes to that route's `useOutletContext()`, as in React Router.
 * From a server layout, `context` crosses to the browser, so it must be serializable.
 *
 * @example
 * <Outlet context={{ endpoint }} />
 */
export function Outlet({ context }: { context?: unknown } = {}): ReactElement | null {
	return useOutlet(context);
}

/**
 * The `context` of the `<Outlet>` that renders this route, as React Router's `useOutletContext`.
 * `undefined` when that `Outlet` passes none. The type is the caller's to state.
 *
 * @example
 * const { endpoint } = useOutletContext<{ endpoint: Endpoint }>();
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- React Router's signature: the caller names the shape.
export function useOutletContext<Context = unknown>(): Context {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React Router types it the same way: the layout and the route agree on the shape.
	return useContext(OutletValueContext) as Context;
}

/**
 * The child route's element, or `null` when no child route matches, as React Router's `useOutlet`.
 * `context` goes to the child's `useOutletContext()`.
 *
 * @example
 * const child = useOutlet();
 * return child ?? <MemberList />;
 */
export function useOutlet(context?: unknown): ReactElement | null {
	const { depth } = useContext(OutletContext);
	// Why `useViewOf`: an `<Outlet />` outside a router renders nothing, and a late hydration reads
	// the document's first page.
	const segment = useViewOf(useContext(RouterContext))?.segments[depth];
	const child = segment != null;
	const dynamic = EBI_DYNAMIC_ROUTES ? segment?.dynamic : undefined;
	// Why the memo: React Router returns the same element while the route and context stay.
	return useMemo(() => {
		if (!child) {
			return null;
		}
		return EBI_DYNAMIC_ROUTES ? (
			segmentAt(dynamic, depth, context)
		) : (
			<SegmentAt depth={depth} context={context} />
		);
	}, [child, depth, context, dynamic]);
}

/**
 * The segment at `depth`. A `dynamic` segment renders in its `slot`, a client reference that only a
 * page with a `dynamic` route loads (see `hole.tsx`). Why above the segment: a request resumes the
 * hole only where each element above it is the build's.
 */
function segmentAt(dynamic: Segment["dynamic"], depth: number, context: unknown): ReactElement {
	const element = <SegmentAt depth={depth} context={context} />;
	if (!EBI_DYNAMIC_ROUTES || dynamic == null) {
		return element;
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Flight decodes the client reference to the component.
	const Fallback = dynamic.fallback as ComponentType | undefined;
	// Why the outlet value around the fallback too: it renders in the route's place, as the route does.
	return (
		<OutletValueContext value={context}>
			<Suspense fallback={Fallback == null ? null : <Fallback />}>
				<HoleContent dynamic={dynamic}>{element}</HoleContent>
			</Suspense>
		</OutletValueContext>
	);
}

/** A `dynamic` segment's content, from the hole module (see `loadHole`). */
function HoleContent({
	dynamic,
	children,
}: {
	dynamic: NonNullable<Segment["dynamic"]>;
	children: ReactNode;
}): ReactNode {
	const { HoleSlot } = use(loadHole());
	return <HoleSlot dynamic={dynamic}>{children}</HoleSlot>;
}

/** The exports of `hole.tsx` that the router reads. */
type HoleModule = {
	HoleError: typeof HoleError;
	HoleSlot: typeof HoleSlot;
	holePayload: typeof holePayload;
};

let holeModule: Promise<HoleModule> | undefined;

/**
 * The client code of `dynamic` routes, loaded once. Why the status: `use` then reads a loaded module
 * with no suspend, such as when the document loaded it before hydration.
 */
// oxlint-disable-next-line typescript/promise-function-async -- `use` needs the same promise on each call, not a new one.
export function loadHole(): Promise<HoleModule> {
	if (holeModule == null) {
		const loading = import("./hole.js");
		holeModule = loading;
		void loading.then(
			(value) => {
				Reflect.set(loading, "status", "fulfilled");
				Reflect.set(loading, "value", value);
				return null;
			},
			(error: unknown) => {
				Reflect.set(loading, "status", "rejected");
				Reflect.set(loading, "reason", error);
				return null;
			},
		);
	}
	return holeModule;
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
 * Why also a segment with no error: a client layout's boundary renders the error of a page under it.
 */
function boundaryOf(segment: Segment): unknown {
	// Why: a request resumes only the holes, so an error with no route boundary in its hole renders
	// ebi's error there.
	if (EBI_DYNAMIC_ROUTES && segment.error != null && segment.dynamic?.errorPage === true) {
		return use(loadHole()).HoleError;
	}
	if (routesById.get(segment.id)?.client == null) {
		return segment.boundary;
	}
	// Why `settled`: a module that failed to load must not throw above every boundary, so a parent
	// boundary renders. Why `use` for that module too: React keeps the promises of a render by the
	// order of the calls. A call that a later try skips gives the next call its promise, so a
	// parent's lookup would throw the error of the module that failed.
	return use(loadClient(segment.id).settled)?.ErrorBoundary;
}

/**
 * Asks for the module of each client route from the segment with a payload's error up to the root.
 * Why: `boundaryOf` waits for one module at a time, so the modules of an error document would else
 * load one after the other. Why each of them: the lookup reads each module up to the boundary, and
 * each route above the boundary renders.
 */
function loadForError(segments: readonly Segment[]): void {
	const index = segments.findIndex((segment) => segment.error != null);
	for (const segment of segments.slice(0, index + 1)) {
		if (typeof routesById.get(segment.id)?.client === "function") {
			void loadClient(segment.id);
		}
	}
}

/** A `meta` descriptor as a head tag. React puts a `<title>`, `<meta>`, or `<link>` into the head. */
function isStylesheet(descriptor: MetaDescriptor): boolean {
	const rel = relOf(descriptor);
	return descriptor.tagName === "link" && rel.includes("stylesheet") && !rel.includes("alternate");
}

/**
 * How React handles a tag: a stylesheet with `precedence` is a managed resource, an `itemProp` tag
 * stays in place, and each other tag goes to the head. React keeps a key to one kind.
 */
function tagKind(descriptor: MetaDescriptor): string {
	if (isStylesheet(descriptor) && descriptor.precedence != null) {
		return "css";
	}
	return descriptor.itemProp == null ? "head" : "scoped";
}

/**
 * The tags of the whole document from the `meta` of each segment that renders, outer layout first.
 * Why here: the router root renders them, and the server makes the HTML of a request's tags from
 * the same elements for the head of a PPR shell.
 */
export function documentTags(
	segments: readonly Pick<Segment, "id" | "head">[],
): (ReactElement | null)[] {
	const lists = segments.map((segment) => segment.head);
	return lists.flatMap((list, depth) =>
		segmentHead(lists, depth)
			.filter((descriptor) => isDocumentTag(descriptor))
			.map((descriptor) =>
				// Why the route's id: another route's tag in the same place is a new element.
				headElement(
					descriptor,
					`head:${segments[depth]?.id ?? depth}:${list?.indexOf(descriptor) ?? 0}`,
				),
			),
	);
}

function headElement(descriptor: MetaDescriptor, index: string): ReactElement | null {
	// Why: the router's key must win over a `key` in the descriptor.
	const { key: _key, ...rest } = descriptor;
	if (rest.tagName === "link") {
		const { tagName: _tagName, ...attributes } = rest;
		return <link {...attributes} key={index} />;
	}
	if (typeof rest.title === "string") {
		return <title key={index}>{rest.title}</title>;
	}
	// The document sets its own charset.
	if (rest.charSet != null) {
		return null;
	}
	// Why text: React finds the tag of the server's HTML by its `content`, and it reads a `0` as no
	// content. The browser would add a second tag and leave the first in the head.
	const { content } = rest;
	const attributes =
		typeof content === "number" || typeof content === "bigint"
			? { ...rest, content: String(content) }
			: rest;
	return <meta {...attributes} key={index} />;
}

/**
 * The navigation guard that `useBlocker` installs. Why a hook: an app with no blocker ships none of
 * its code.
 */
type NavigationGuard = {
	/**
	 * Returns true when a blocker stops a link, `navigate()`, or a submit. `go` runs the navigation
	 * later.
	 */
	push: (
		href: string,
		action: "PUSH" | "REPLACE",
		run: { go: () => void; drop?: () => void },
	) => boolean;
	/** Returns true when the guard handles this popstate: one that a blocker stops, or one that it causes. */
	pop: (state: unknown) => boolean;
	/** Another page committed, so a prompt for an older navigation ends. */
	commit: () => void;
	/** The back/forward cache restored the page, so no older back or forward is pending. */
	reset: () => void;
};
let guard: NavigationGuard | null = null;
/** The path and query of the page on screen. Why not `location`: on back or forward, it shows the next entry first. */
function screenUrl(): string {
	return onScreen.state?.url ?? location.pathname + location.search;
}

/** The page on screen takes the current history entry, as after a move to one of its fragments. */
function claimEntry(): void {
	onScreen = { ...onScreen, ...entryNow() };
}

/** Why: a replace that did not commit already wrote its URL into the entry on screen. */
function restoreUrl(): void {
	const { entry, index, href } = onScreen;
	if (indexOf(history.state) === index && location.href !== href) {
		history.replaceState({ ebi: entry, idx: index }, "", href);
	}
}

/**
 * Whether the visitor left the page at `path`: another page is on screen, or a navigation or a form
 * submit that is not a quiet reload is on its way. Why: a fetcher's redirect must not leave the page
 * that the visitor chose after its submit, or skip that page's blocker.
 */
function leftPage(path: string): boolean {
	const moving = latestNavigation !== committedNavigation && quietRead !== latestNavigation;
	return moving || screenUrl() !== path;
}

/**
 * The page that a submit to `path` commits, when it is not the page on screen, and whether the
 * submit asks for each server segment.
 */
function submitTarget(
	path: string,
	{ sentAt, carries }: { sentAt: number; carries: boolean },
): { target: readonly Match[] | undefined; all: boolean } {
	const target = path === screenUrl() ? undefined : findMatches(path);
	// Why each segment for a carried reload: its commit ends that reload, as a read would.
	return { target, all: target != null || (carries && carry(sentAt)) };
}
/** Ends the pending navigation and keeps the page on screen. The router sets it. */
let cancelPending: (() => void) | undefined;
/**
 * Sends a client form submit, as a `<form method="post">` does: a blocker can stop it, and it ends
 * when its page commits or the submit fails. The router sets it.
 */
let submitForm: ((action: URL, body: SubmitBody) => Promise<void>) | undefined;
/**
 * Ends when the router first sets `submitForm`. Why: a child's effect runs before the router's, and
 * its submit must still go through the router.
 */
const { promise: submitReady, resolve: readySubmit } = Promise.withResolvers<undefined>();
/** A form submit's fields, in the encoding that the form asks for. */
type SubmitBody = FormData | URLSearchParams | Blob;
/**
 * A fetcher's GET that started before its page committed: for the URL that it loaded, while no
 * newer load or submit of the fetcher (`version`) took over.
 */
type StartedLoad = {
	href: string;
	version: number;
	response: Promise<Response>;
	abort: AbortController;
};
/** A fetcher that loaded data with `load`. */
type LoadedFetcher = {
	/** Sends the GET of its last load again, or nothing when a submit replaced that load. */
	start: () => StartedLoad | null;
	/** Loads its data again, from `started` when that GET is for its last load. */
	again: (started?: StartedLoad) => Promise<void>;
};
/**
 * The fetchers that loaded data with `load`: each loads it again after an action or a
 * `revalidate()`, as React Router's fetchers do.
 */
const loadedFetchers = new Set<LoadedFetcher>();
/**
 * The GETs of a mutation's fetcher reloads, sent beside the read of navigation `id`. Why: the
 * fetchers then wait for no round trip after the page commits, as React Router reads both at the
 * same time. Why the id: only that read's commit takes them, not a later page's.
 */
let earlyLoads: { id: number; loads: Map<LoadedFetcher, StartedLoad> } | undefined;

/** Aborts the early GETs that no reload took. */
function dropEarlyLoads(): void {
	for (const started of earlyLoads?.loads.values() ?? []) {
		started.abort.abort();
	}
	earlyLoads = undefined;
}

/**
 * Sends the GET of each loaded fetcher now, after a mutation's action ended, beside the read of
 * navigation `id`: of `to`, of the page of a form submit's `action`, or of the page on screen. With
 * an `id` older than the newest navigation, it only drops the older early GETs. The reload at that
 * navigation's commit takes the answers. Why only for the page on screen: a page that the mutation
 * leaves loads none of its fetchers. Why it replaces older early GETs: they started before this
 * action. Why none after a form submit that redirects: the redirect's own navigation commits.
 */
function startFetcherReloads(id: number, to?: string, action?: URL): void {
	dropEarlyLoads();
	const from = screenUrl();
	const next = new URL(action?.href ?? to ?? from, location.href);
	// Why not for an older navigation: a newer one owns the page, and its commit decides.
	if (
		(action != null && to != null) ||
		loadedFetchers.size === 0 ||
		id < latestNavigation ||
		next.origin !== location.origin ||
		next.pathname + next.search !== from
	) {
		return;
	}
	const loads = new Map<LoadedFetcher, StartedLoad>();
	for (const fetcher of loadedFetchers) {
		const started = fetcher.start();
		if (started != null) {
			loads.set(fetcher, started);
		}
	}
	earlyLoads = { id, loads };
}

/**
 * The early GETs for the commit of navigation `committed`. Why an older batch is aborted: its read
 * was canceled or replaced, so its answers can be from before a newer write. A newer batch stays
 * for its own commit.
 */
function takeEarlyLoads(committed: number): Map<LoadedFetcher, StartedLoad> | undefined {
	const batch = earlyLoads;
	if (batch == null || batch.id > committed) {
		return undefined;
	}
	earlyLoads = undefined;
	if (batch.id < committed) {
		for (const started of batch.loads.values()) {
			started.abort.abort();
		}
		return undefined;
	}
	return batch.loads;
}

/**
 * Loads the data of each loaded fetcher again after the commit of navigation `committed`, from the
 * early GETs that a mutation sent beside its read. Why after the page commits: only the fetchers of
 * the page on screen show an answer, and the commit must not replace their answers, such as an
 * error. A fetcher that the commit removed aborts its GET.
 */
async function reloadLoaded(committed: number): Promise<void> {
	const started = takeEarlyLoads(committed);
	for (const [fetcher, load] of started ?? []) {
		if (!loadedFetchers.has(fetcher)) {
			load.abort.abort();
		}
	}
	if (loadedFetchers.size === 0) {
		return;
	}
	reloadingFetchers += 1;
	syncRevalidation();
	try {
		await Promise.all(
			[...loadedFetchers].map(async (fetcher) => fetcher.again(started?.get(fetcher))),
		);
	} finally {
		reloadingFetchers -= 1;
		syncRevalidation();
	}
}
/**
 * Owes the loaded fetchers a reload at the commit of navigation `id`, and sends their GETs now, as
 * `startFetcherReloads` says. Why now: the action ended, so they read its result.
 */
function oweFetchers(id: number, to: string | undefined, action?: URL): void {
	fetchersOwedAt = id;
	fetcherReloads?.start(id, to, action);
}
/** A fetcher follows its redirect, so the action already ran: a blocker must not stop it. */
let following = false;

/** Runs a navigation that no blocker stops. Why `finally`: a throw must not leave every later one unguarded. */
function unguarded(go: () => void): void {
	following = true;
	try {
		go();
	} finally {
		following = false;
	}
}

/** What `useBlocker` reads from the router. Not public API. */
export const blockerHost = {
	install(next: NavigationGuard): void {
		guard = next;
	},
	shown: (): Shown => onScreen,
	cancel: (): void => cancelPending?.(),
	restoreUrl,
	entryOf,
	/** Whether the router renders `path`: a route that is not a resource route. */
	renders: (path: string): boolean => {
		const leaf = findMatches(path)?.at(-1);
		return leaf != null && leaf.route.kind !== "resource";
	},
};

/**
 * Goes to a new fragment of the page on screen with no request, as a fragment link does. Returns
 * false for any other URL.
 */
function moveInPage(
	target: URL,
	{ replace, keep }: { replace: boolean; keep: boolean | undefined },
): boolean {
	if (target.hash === "" || !samePage(target.href) || currentEntry !== onScreen.entry) {
		return false;
	}
	// Why: an older navigation that still loads must not replace the page after this move.
	cancelPending?.();
	moveEntry({ pop: false, replace, href: target.href, fragment: true });
	claimEntry();
	startScroll({
		path: target.pathname + target.search,
		index: currentIndex,
		mode: scrollMode({ pop: false, keep }),
	});
	settleScroll();
	return true;
}

function applyState(current: State, next: SetStateAction<State>): State {
	return typeof next === "function" ? next(current) : next;
}

/**
 * The browser's one Query client: the document owns it. The client comes from the app's
 * `ebi({ query: { client } })` module, or ebi's default.
 */
let browserQueryClient: QueryClient | undefined;

/**
 * The Query client of each document that the server renders, by the document's payload. Why a
 * client for each document: a client shared between requests would give one visitor's data to
 * another. Why by the payload: each render of a document decodes its own payload, and the client
 * goes with it.
 */
const serverClients = new WeakMap<Payload, QueryClient>();

/**
 * The Query client of a document. Why not in the router's state: a root that suspends before its
 * first commit, such as for a query with no `Suspense` boundary above it or for the module of an
 * error boundary, loses its state, and React renders it again. A client in that state would be new
 * on each try. It would start each query again in the browser, and hold no late query of the
 * server's on the server.
 */
function clientOf(initial: Payload): QueryClient {
	if (isBrowser) {
		browserQueryClient ??= createQueryClient();
		return browserQueryClient;
	}
	let client = serverClients.get(initial);
	if (client == null) {
		client = createQueryClient();
		serverClients.set(initial, client);
	}
	return client;
}

/** The router root. The ssr and browser entries render it with the document's payload. */
export function Router({ initial }: { initial: Payload }): ReactNode {
	const client = clientOf(initial);
	// Why a reducer: React runs it when it renders, while `useState` can run an updater when it is
	// dispatched. A navigation's updater must see a newer navigation that starts before React renders.
	const [state, setState] = useReducer(applyState, undefined, (): State => {
		// Why here: the payload arrives once, and the queries must hold their data before the route
		// that declares them renders. A settled promise seeds at once; else this callback runs before React's own.
		for (const item of initial.queries ?? []) {
			const entries = item.entries as ReadablePromise<readonly QueryEntry[]>;
			if (entries.status === "fulfilled" && entries.value != null) {
				seed(client, entries.value);
			} else {
				void entries.then((value) => {
					seed(client, value);
					return null;
				}, ignore);
			}
		}
		if (isBrowser) {
			segmentDirectory = initial.segmentDirectory;
			shown = initial.segments;
			currentEntry = entryOf(history.state) ?? nextEntry++;
			currentIndex = indexOf(history.state) ?? history.length - 1;
			// Why: a return from another document to an entry that the router left does not get the
			// browser's restoration, so the router restores it.
			if (history.scrollRestoration === "manual") {
				pendingScroll = { path: initial.url, index: currentIndex, mode: "restore" };
			}
			const existing: unknown = history.state;
			history.replaceState(
				{
					...(typeof existing === "object" ? existing : null),
					ebi: currentEntry,
					idx: currentIndex,
				},
				"",
			);
		}
		return {
			url: initial.url,
			segments: initial.segments,
			leaf: initial.leaf,
			queries: initial.queries,
			at: isBrowser ? entryNow() : onScreen,
		};
	});
	const [navigation] = useState(() => createStore<Navigation>(IDLE));
	// Why urgent: a pending indicator and a disabled submit button must show at once. A transition
	// waits for each other transition, such as a page that suspends.
	const setNavigation = useCallback(
		(next: SetStateAction<Navigation>): void => {
			// Why a count: a newer submit, such as one from the next page's layout effect, keeps its
			// state when the commit before it settles.
			if (typeof next !== "function" && next.state !== "idle") {
				pendingOps += 1;
				opOf.set(next, pendingOps);
			}
			setStore(navigation, next);
		},
		[navigation],
	);
	// Why at the commit: the navigation state stays `loading` or `submitting` until its page is on
	// screen, and a component that reads it never sees `idle` beside the old page.
	useLayoutEffect(() => {
		if (settleAt === pendingOps) {
			settleAt = null;
			setStore(navigation, IDLE);
		}
		commitCarried(state.nav ?? 0);
		settleNavigation(state.nav ?? 0);
		// Why a layout effect: a fetcher that the commit removed has left `loadedFetchers` by now.
		if (fetchersOwedAt != null && (state.nav ?? 0) >= fetchersOwedAt) {
			fetchersOwedAt = undefined;
			void fetcherReloads?.reload(state.nav ?? 0);
		}
	}, [state, navigation]);

	const navigate = useCallback(
		async (
			to: string,
			options: InternalOptions & {
				pop?: boolean;
				/** A revalidation: no history entry, no scroll, and no navigation state. */
				quiet?: boolean;
			} = {},
		): Promise<void> => {
			const { preventScrollReset, viewTransition: animate } = options;
			const replace = options.replace === true;
			const pop = options.pop === true;
			const quiet = options.quiet === true;
			const target = new URL(to, location.href);
			const path = target.pathname + target.search;
			// Why: on back or forward, the entry that the visitor went to is the one to replace.
			const mode = { replace: replace || pop };
			const matches = routerMatches(target, mode);
			const leaf = matches?.at(-1);
			if (matches == null || leaf == null) {
				return;
			}
			const id = ++latestNavigation;
			navigationAbort?.abort();
			const fresh = startNavigation(id, { quiet, fresh: options.fresh === true });
			pendingNavigation =
				pop || quiet
					? null
					: {
							href: target.href,
							options: { replace, preventScrollReset, viewTransition: animate },
						};
			if (!prefetchQueries(path, client)) {
				return;
			}
			loadClients(matches);
			let loaded = fresh ? undefined : viewWithNoWait({ path, matches, pop });
			// The operation that this navigation's commit settles. Why read at the start: a submit that
			// starts while the payload loads has a newer number, and it must stay pending (#98).
			let op = pendingOps;
			if (loaded == null) {
				if (!quiet) {
					setNavigation({ state: "loading", location: path });
					op = pendingOps;
				}
				try {
					loaded = await readFor(id, path, { fresh });
				} catch {
					// The payload failed: a document load still works, and shows the server's error page.
					if (id === latestNavigation) {
						loadDocument(target.href, mode);
					}
					return;
				}
				if (id !== latestNavigation) {
					return;
				}
			} else {
				// The navigation needs no request, so the prefetch ends.
				dropHandoff();
			}
			if (loaded == null) {
				loadDocument(target.href, mode);
				return;
			}
			if (!Array.isArray(loaded)) {
				enterRedirect({ pop });
				// Why not `mode`: on back or forward, React Router pushes the target after the entry that the
				// visitor went to.
				await follow(loaded, { replace });
				return;
			}
			/**
			 * Shows the page and returns its segments. A quiet one keeps its history entry, its scroll,
			 * the navigation state, and its client segments, so their state stays.
			 */
			const commit = (page: Segment[]): Segment[] => {
				const committed = quiet ? keepClients(page) : page;
				pendingNavigation = null;
				// Why: the page's Flight stream still fills its Suspense boundaries, so a newer navigation
				// or submit must not abort it.
				navigationAbort = undefined;
				// Why: a prefetch from during a fresh read holds the layouts from before it.
				if (fresh) {
					dropHandoff();
				}
				if (!quiet) {
					moveEntry({ pop, replace, href: target.href });
					startScroll({
						path,
						index: currentIndex,
						mode: scrollMode({ pop, keep: preventScrollReset }),
					});
					settleAt = op;
				}
				shown = committed;
				shownIsCurrent = true;
				const at = entryNow();
				const from = onScreen.state?.url ?? location.pathname + location.search;
				commitIn(id, animate === true && !quiet && !pop ? { from, to: path } : null, () => {
					// Why the check: a newer navigation replaces this one. Its page must not commit while the
					// newer one loads, as it would when its render reads the newer `loading` state (#98).
					setState((current) =>
						id === latestNavigation
							? {
									at: quiet ? current.at : at,
									url: path,
									segments: committed,
									leaf: { id: leaf.route.id, params: leaf.params },
									settles: quiet ? current.settles : op,
									nav: id,
								}
							: current,
					);
				});
				return committed;
			};
			const committed = commit(loaded);
			const hole = await fillHoles(path, committed, setState);
			// Why replace: the page committed, so its entry is the one that the redirect replaces. Why
			// push on back or forward: React Router pushes a loader's target after the entry.
			if (hole != null && id === latestNavigation) {
				await follow(hole, { replace: !pop });
			}

			async function follow(redirect: Redirect, entry: { replace: boolean }): Promise<void> {
				const next = { replace: entry.replace || redirect.reload === true };
				if (redirect.document) {
					keepManualScroll = pop && !next.replace;
					loadDocument(redirect.to, next);
				} else {
					await navigate(redirect.to, { ...next, preventScrollReset, fresh });
				}
			}
		},
		[client],
	);
	/** A navigation that the visitor starts: a link or `navigate()`. A blocker can stop it. */
	const request = useCallback(
		(to: string, options: InternalOptions = {}): void => {
			// A new fragment of the page on screen: no request, and no blocker, as with a fragment link.
			// Why not after a mutation: the page's data changed, so it loads again.
			if (
				options.fresh !== true &&
				moveInPage(new URL(to, location.href), {
					replace: options.replace === true,
					keep: options.preventScrollReset,
				})
			) {
				return;
			}
			const go = (): void => {
				void navigate(to, options);
			};
			if (
				following ||
				guard?.push(to, options.replace === true ? "REPLACE" : "PUSH", { go }) !== true
			) {
				go();
			}
		},
		[navigate],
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

	/** Loads the page on screen again, fresh, as a quiet navigation to its URL. */
	const reload = useCallback((): void => {
		keptPages.clear();
		void navigate(screenUrl(), {
			replace: true,
			fresh: true,
			quiet: true,
		});
	}, [navigate]);
	useLayoutEffect(() => {
		reloadShown = reload;
		return () => {
			reloadShown = undefined;
		};
	}, [reload]);

	/**
	 * Loads the server segments of the page on screen again, as a quiet navigation, so the router's
	 * one owner of the page orders it with links and submits. It settles when a page with the new data
	 * commits. A newer reload replaces a quiet read on its way. With a navigation or a submit on its
	 * way, it waits for that one instead; with `required`, for a mutation, it then loads again, unless
	 * a newer navigation or submit takes the reload.
	 */
	const revalidate = useCallback(
		async ({ required = false }: { required?: boolean } = {}): Promise<void> => {
			if (leaving) {
				return;
			}
			const { promise, resolve } = Promise.withResolvers<undefined>();
			const end = (): void => {
				resolve(undefined);
			};
			const free = latestNavigation === committedNavigation || quietRead === latestNavigation;
			if (required || free) {
				owed.push(end);
				// Why now: the navigation takes the owed reloads when it starts. Why the GETs of a
				// mutation's reloads here: the action ended, so they read its result beside this read.
				if (free) {
					reload();
				}
				// Why -1 when the read waits: it drops the early GETs of the read on its way, which
				// started before this write, and sends none.
				fetcherReloads?.start(required && free ? latestNavigation : -1);
			} else {
				revalidations.push({ id: latestNavigation, resolve: end });
			}
			syncRevalidation();
			await promise;
			await fetcherReloads?.reload(committedNavigation);
		},
		[reload],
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
				// Why check again: the page can remove the link's href, or start a document load, in the dwell.
				if (leaving || sameOriginAnchor(anchor) == null) {
					return;
				}
				const target = new URL(anchor.href);
				const path = target.pathname + target.search;
				const leaf = findMatches(path)?.at(-1)?.route;
				// Why only the module: the route opted out because its loader costs the server on each hover.
				if (leaf?.intent === false) {
					// A new intent replaces the prefetched page, as a prefetch does, so a later click asks again.
					if (handoff?.path !== path) {
						dropHandoff();
					}
					if (typeof leaf.client === "function") {
						void loadClient(leaf.id).catch(ignore);
					}
					return;
				}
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
		const onClick = (event: MouseEvent): void => {
			const anchor = sameOriginAnchor(event.target);
			if (anchor == null || !isPlainClick(event)) {
				return;
			}
			const url = new URL(anchor.href);
			if (url.pathname === location.pathname && url.search === location.search && url.hash !== "") {
				// Why: the browser scrolls to the fragment after this event, and back must return here.
				pendingScroll = null;
				saveScroll();
				return;
			}
			event.preventDefault();
			// Why: the click is the intent, so the hover's prefetch must not start after a blocker stops it.
			if (pending?.anchor === anchor) {
				clearTimeout(pending.timer);
			}
			request(anchor.href, {
				preventScrollReset: anchor.dataset.keepScroll != null,
				viewTransition: anchor.dataset.viewTransition != null,
			});
		};
		/**
		 * Commits the page of a POST to another page at its URL, as a navigation. Each segment is the
		 * answer's, else a client route's own. A segment that the answer lacks loads the document.
		 */
		function commitTarget(
			action: URL,
			matches: readonly Match[],
			{ fresh, op, nav }: { fresh: readonly Segment[]; op: number; nav: number },
		): void {
			// Why the id too: a layout id can equal a page's key, as `page@/path`.
			const found = matches.map(
				(match) =>
					fresh.find(({ key, id }) => key === match.key && id === match.route.id) ??
					(match.route.client == null ? undefined : clientSegment(match)),
			);
			const leaf = matches.at(-1);
			if (leaf == null || !found.every((segment) => segment != null)) {
				loadDocument(action.href);
				return;
			}
			const path = action.pathname + action.search;
			if (!prefetchQueries(path, client)) {
				return;
			}
			moveEntry({ pop: false, replace: false, href: action.href });
			startScroll({ path, index: currentIndex, mode: scrollMode({ pop: false, keep: undefined }) });
			shown = found;
			shownIsCurrent = true;
			const at = entryNow();
			startTransition(() => {
				setState((current) =>
					nav === latestNavigation
						? {
								at,
								url: path,
								segments: found,
								leaf: { id: leaf.route.id, params: leaf.params },
								settles: op,
								nav,
							}
						: current,
				);
			});
		}
		/** Sends the submit. Returns the navigation whose commit or end ends it. */
		async function submit(action: URL, body: SubmitBody): Promise<number> {
			setNavigation({ state: "submitting", formAction: action.pathname + action.search });
			// Why read here: a newer submit or navigation that starts during the POST has a newer number.
			const op = pendingOps;
			// Why a navigation: the submit owns the page, as in React Router, so a navigation or a
			// revalidation on its way ends, and a newer one makes this answer old. Why not during back or
			// forward: the browser already shows the next entry, so its page must commit there. The
			// submit's answer shows until then, as on a page with no router.
			const entry = entryOf(history.state);
			const traversing = entry != null && entry !== onScreen.entry;
			const sentAt = traversing ? latestNavigation : ++latestNavigation;
			if (!traversing) {
				navigationAbort?.abort();
				pendingNavigation = null;
			}
			// Why after the writes on their way: their answers can ask for a reload, which this answer
			// then carries, and the newest action's answer shows.
			const earlier = [...writes];
			const done = startWrite();
			try {
				if (earlier.length > 0) {
					await Promise.all(earlier);
				}
				await send(action, body, { op, sentAt, traversing });
			} finally {
				done();
			}
			return sentAt;
		}
		async function send(
			action: URL,
			body: SubmitBody,
			{ op, sentAt, traversing }: { op: number; sentAt: number; traversing: boolean },
		): Promise<void> {
			// A POST to another page is a navigation to it, as in React Router: the answer holds each of
			// its server segments, and the page commits at its URL.
			// Why not during back or forward: that navigation's own read carries the reloads.
			const planned = submitTarget(action.pathname + action.search, {
				sentAt,
				carries: !traversing && sentAt === latestNavigation,
			});
			/** Ends this submit's navigation. Why not during back or forward: that navigation is still on its way. */
			const end = (): void => {
				if (!traversing) {
					settleNavigation(sentAt);
				}
			};
			/**
			 * Whether a newer navigation or submit owns the page, or the back or forward that this submit
			 * left on its way committed, so this answer is old.
			 */
			const old = (): boolean =>
				sentAt !== latestNavigation || (traversing && committedNavigation >= sentAt);
			let { target } = planned;
			const { all } = planned;
			/** Sets `idle` only when this submit still owns the navigation state. */
			const idle = (): void => {
				setNavigation((current) => (opOf.get(current) === op ? IDLE : current));
			};
			let payload: NavPayload;
			try {
				payload = await fetchPayload(action, {
					method: "POST",
					body,
					headers: { "x-ebi": "action", ...(all && { "x-ebi-page": "all" }) },
				});
			} catch (error) {
				// The session ended, or middleware redirected the POST, as to a login page: a document load
				// of the form's target gets the server's answer. Why not send the form again: a redirect
				// does not show that the action did not run.
				if (!(error instanceof NoPayloadError)) {
					end();
					throw error;
				}
				// Why forget, also for a page that is gone or a redirect: the action can have run.
				forgetPages();
				const failed = statusError(error);
				// Why the check: the visitor went to another page during the POST.
				if (loadsDocument(error) && sentAt === latestNavigation) {
					// Why idle: a document answer such as a 204 leaves this page in place.
					setNavigation(IDLE);
					loadDocument(action.href);
					return;
				}
				// A 2xx leaves the page as it is. Why not commit it: the leaf on screen is from before the
				// action, so it must not count as current for back.
				if (failed == null) {
					idle();
					end();
					// Why also for an old answer: the action ran, so the page loads its data again, as in
					// React Router.
					void revalidate({ required: true }).catch(reportError);
					return;
				}
				// An error status renders the leaf's boundary on screen, as an action's thrown error does.
				target = undefined;
				const leaf = shown.at(-1);
				payload = { segments: leaf == null ? [] : [{ ...leaf, element: null, error: failed }] };
				// Why: this commit has no fresh layouts, so the reloads that it carried load after it.
				if (!traversing && carrier?.id === sentAt) {
					owed.unshift(...carrier.waiters);
					carrier = undefined;
				}
			}
			// An old answer's redirect and result do not show, but the action ran, so the page loads its
			// data again.
			if (old()) {
				idle();
				if (changedData(payload)) {
					void revalidate({ required: true }).catch(reportError);
				}
				return;
			}
			// Why: the action can change what a loaded fetcher shows, as in React Router. The commit of
			// this page, or of the redirect's, loads them.
			if (changedData(payload)) {
				oweFetchers(sentAt, payload.redirect, action);
			}
			if (payload.redirect != null) {
				forgetPages();
				setNavigation(IDLE);
				if (payload.reload === true) {
					loadDocument(payload.redirect);
					return;
				}
				// Why fresh: the layouts on screen are from before the action, so the target loads them too.
				await navigate(payload.redirect, { fresh: true });
				// A redirect to a download: no navigation took over, and the page stays with its data from
				// before the action.
				if (latestNavigation === sentAt) {
					end();
					void revalidate({ required: true }).catch(reportError);
				}
				return;
			}
			// Why the page on screen stays out of the kept pages (`forgetPages` marks it so): it shows the
			// action's result, and back to its entry must load the page again with no action data, as in
			// React Router.
			forgetPages();
			settleAt = op;
			if (target != null) {
				commitTarget(action, target, { fresh: payload.segments, op, nav: sentAt });
				return;
			}
			startTransition(() => {
				setState((current) => {
					// Why the leaf apart: the answer ends with the action's page, which replaces the leaf.
					const leaf = payload.segments.at(-1);
					const layouts = withFresh(current.segments.slice(0, -1), payload.segments);
					const segments = leaf == null ? current.segments : [...layouts, leaf];
					shown = segments;
					// Why the state's own number during back or forward: that navigation is still on its way.
					return { ...current, segments, settles: op, nav: traversing ? current.nav : sentAt };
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
			// Why the form data now: the form can change while a blocker waits for the visitor.
			void requestSubmit(action, new FormData(form, submitter));
		};
		async function requestSubmit(action: URL, body: SubmitBody): Promise<void> {
			const { promise, resolve } = Promise.withResolvers<undefined>();
			const end = (): void => {
				resolve(undefined);
			};
			const run = async (): Promise<void> => {
				try {
					const id = await submit(action, body);
					// Why wait: the caller reads the page that the submit commits. Why not for a document
					// load: this page can stay, such as for a 204, and then nothing commits.
					if (!leaving && id > committedNavigation) {
						revalidations.push({ id, resolve: end, submit: true });
						return;
					}
				} catch (error) {
					setNavigation(IDLE);
					reportError(error);
				}
				end();
			};
			const start = (): void => {
				void run();
			};
			// Why: a submit is a navigation, so a blocker stops it before its POST. Why no fragment: a POST
			// to the page on screen is not a move within the page. To that page, it replaces, as in React Router.
			const path = action.pathname + action.search;
			const kind = path === location.pathname + location.search ? "REPLACE" : "PUSH";
			// Why `end` for a stop: the visitor can stay, and then the submit never starts.
			if (guard?.push(path, kind, { go: start, drop: end }) !== true) {
				start();
			}
			await promise;
		}
		submitForm = requestSubmit;
		readySubmit(undefined);
		// Why: the back/forward cache can restore the page as it was during a navigation or a submit.
		const onPageShow = (event: PageTransitionEvent): void => {
			if (event.persisted) {
				// Why: another document of this origin can have written offsets while this one was frozen.
				scrollOffsets = null;
				history.scrollRestoration = "manual";
				leaving = false;
				// Why: the document load that `leaving` stood for did not happen, so no navigation is on its way.
				settleNavigation(latestNavigation);
				keepManualScroll = false;
				guard?.reset();
				setNavigation(IDLE);
			}
		};
		const onPop = (): void => {
			if (guard?.pop(history.state) === true) {
				return;
			}
			// Why: a fragment link adds an entry for the page on screen. It has no state until `onHash` gives
			// it the page's id, and Chrome sends `popstate` for it before `hashchange`.
			const entry = entryOf(history.state);
			const index = indexOf(history.state);
			if (entry == null) {
				return;
			}
			// Why now: the page on screen is still the one that the visitor leaves.
			saveScroll();
			if (entry !== onScreen.entry) {
				// Why the fallback: an entry that an earlier ebi wrote has no index. Its page still loads.
				currentIndex = index ?? currentIndex;
				void navigate(location.href, { pop: true });
				return;
			}
			// Back to the page on screen while the next page waits to render or to be read, such as
			// forward before a back's read answers: that navigation ends.
			if (currentEntry !== onScreen.entry || readingNavigation === latestNavigation) {
				cancelPending?.();
			}
			currentIndex = index ?? currentIndex;
			// Back and forward between two fragments of the page on screen. With manual restoration, the
			// browser does not scroll for them.
			claimEntry();
			if (history.scrollRestoration === "manual") {
				startScroll({
					path: location.pathname + location.search,
					index: currentIndex,
					mode: "restore",
				});
				settleScroll();
			}
		};
		// Why auto: a reload gets the browser's own restoration. The map goes to session storage, so the
		// next document can restore the entries before this one.
		const onPageHide = (): void => {
			saveScroll();
			try {
				if (globalThis.top === globalThis.self) {
					sessionStorage.setItem(
						SCROLL_STORAGE_KEY,
						JSON.stringify([...offsets()].flatMap(([index, [x, y]]) => [index, x, y])),
					);
				}
			} catch {
				// Why: storage can be off or full.
			}
			// Why not for an entry that a redirect left on back or forward: its page is not on screen, so
			// its next document restores the saved offset, which needs manual restoration.
			if (entryOf(history.state) === onScreen.entry && !keepManualScroll) {
				history.scrollRestoration = "auto";
			}
		};
		const onHash = (): void => {
			if (history.state == null) {
				currentIndex = onScreen.index + 1;
				claimEntry();
				history.replaceState({ ebi: currentEntry, idx: currentIndex }, "");
			}
		};
		// Why: once the visitor scrolls, a scroll that waits for a hole must not move the page.
		const dropScroll = (): void => {
			if (scrollWatch != null) {
				pendingScroll = null;
				settleScroll();
			}
		};
		const dropScrollOnKey = (event: KeyboardEvent): void => {
			if (SCROLL_KEYS.has(event.key)) {
				dropScroll();
			}
		};
		document.addEventListener("mouseover", arm, { passive: true });
		document.addEventListener("focusin", arm);
		document.addEventListener("touchstart", arm, { passive: true });
		document.addEventListener("mouseout", disarm, { passive: true });
		document.addEventListener("click", onClick);
		document.addEventListener("submit", onSubmit);
		globalThis.addEventListener("popstate", onPop);
		globalThis.addEventListener("hashchange", onHash);
		globalThis.addEventListener("pageshow", onPageShow);
		globalThis.addEventListener("pagehide", onPageHide);
		globalThis.addEventListener("wheel", dropScroll, { passive: true });
		globalThis.addEventListener("touchmove", dropScroll, { passive: true });
		globalThis.addEventListener("keydown", dropScrollOnKey, { passive: true });
		return () => {
			document.removeEventListener("mouseover", arm);
			document.removeEventListener("focusin", arm);
			document.removeEventListener("touchstart", arm);
			document.removeEventListener("mouseout", disarm);
			document.removeEventListener("click", onClick);
			document.removeEventListener("submit", onSubmit);
			globalThis.removeEventListener("popstate", onPop);
			globalThis.removeEventListener("hashchange", onHash);
			globalThis.removeEventListener("pageshow", onPageShow);
			globalThis.removeEventListener("pagehide", onPageHide);
			globalThis.removeEventListener("wheel", dropScroll);
			globalThis.removeEventListener("touchmove", dropScroll);
			globalThis.removeEventListener("keydown", dropScrollOnKey);
			submitForm = undefined;
			pendingScroll = null;
			settleScroll();
		};
	}, [navigate, prefetch, request, revalidate]);

	useEffect(() => {
		// Why the fallback: Safari has no `requestIdleCallback`. Why the timeout: Chromium runs an idle
		// callback after a frame, and a page that draws nothing more after hydration has no next frame.
		if (typeof requestIdleCallback === "function") {
			const id = requestIdleCallback(loadPrefetchChunks, { timeout: 200 });
			return () => {
				cancelIdleCallback(id);
			};
		}
		const timer = setTimeout(loadPrefetchChunks, 200);
		return () => {
			clearTimeout(timer);
		};
	}, []);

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
			shown = [];
			shownIsCurrent = false;
			// Why the page too: a cancel of the reload must not make the old code's page current again.
			onScreen = { ...onScreen, current: false };
			saveScroll();
			void (pendingNavigation == null
				? navigate(location.href, { pop: true })
				: navigate(pendingNavigation.href, pendingNavigation.options));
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

	// Why an insertion effect: it runs before each layout effect of the page, so a navigation that a
	// child starts there sees the page that it leaves.
	useInsertionEffect(() => {
		onScreen = {
			// Why the check: a fragment move gave the page a newer entry than its state names.
			...(onScreen.state?.at === state.at ? onScreen : state.at),
			state,
			// Why the check: `shownIsCurrent` is about `shown`, which can be the segments of a
			// navigation on its way while the page on screen renders again.
			current: state.segments === shown ? shownIsCurrent : onScreen.current,
		};
	}, [state]);

	useEffect(() => {
		cancelPending = () => {
			latestNavigation += 1;
			// Why: the page on screen stays, so no navigation is on its way.
			settleNavigation(latestNavigation);
			navigationAbort?.abort();
			pendingNavigation = null;
			// The history slot goes back to the page on screen, each part of it: the scroll, the URL of
			// the entry, the entry, and the segments.
			const committed = onScreen.state;
			// Why the check: the page on screen can still owe its own scroll, such as when a child's
			// layout effect starts the navigation that a blocker stops.
			if (owedScroll() == null) {
				endScroll();
			}
			restoreUrl();
			currentEntry = onScreen.entry;
			currentIndex = onScreen.index;
			setNavigation(IDLE);
			// Why: a page that waits in a transition renders after it, so the state on screen wins, and
			// back keeps the segments on screen for this entry.
			if (committed != null) {
				shown = committed.segments;
				setState(committed);
			}
			// Why: the navigation set it for its own segments, or cleared it for a redirect's entry.
			shownIsCurrent = onScreen.current;
		};
		return () => {
			cancelPending = undefined;
		};
	}, []);

	useEffect(() => {
		addAnnouncer();
	}, []);
	const spokenAt = useRef(state.at);
	// Why a layout effect: the scroll moves before the browser paints the committed page.
	// Why the path: a child's layout effect can start the next navigation before this effect runs.
	useLayoutEffect(() => {
		guard?.commit();
		const waiting = pendingScroll?.path === state.url ? pendingScroll : null;
		// Why once for each entry: a hole that fills renders the same entry again. Why apart from the
		// scroll: a child's layout effect can go to a fragment of the new page, and settle its scroll,
		// first.
		if (spokenAt.current !== state.at) {
			spokenAt.current = state.at;
			announce(state.at.href, waiting?.mode);
		}
		speak(state.segments);
		// Why the check after `announce`: a blur handler that its focus runs can start the next
		// navigation, which owns the scroll then.
		if (waiting == null || waiting !== pendingScroll) {
			return;
		}
		settleScroll();
	}, [state]);

	loadForError(state.segments);
	const plan = errorPlan(state.segments, boundaryOf);
	const routeError = plan?.error;
	// Each boundary fallback on screen for an error in the browser. Why each: two outlets can each show
	// one. A fallback that goes, such as on a retry or back, ends its own registration.
	const [catches, setCatches] = useState<readonly { segments: Segment[]; depth: number }[]>([]);
	const onCatch = useCallback((segments: Segment[], depth: number): (() => void) => {
		const mark = { segments, depth };
		setCatches((list) => [...list, mark]);
		return () => {
			setCatches((list) => list.filter((item) => item !== mark));
		};
	}, []);
	// Why one owner of the document's tags, outside each Suspense boundary of the app: a boundary
	// that renders again in the browser, such as for a query that misses the server's budget, must not
	// lose its tags in the server HTML or leave a copy behind, and two outlets give one set. Why
	// `meta` can render here before its page: it reads only the loader's data. A route that an error
	// replaces, and each route under it, sets no tags. Why for a PPR shell too: the server writes the
	// request's tags into the head of the shell (see `documentTags`), and React takes the tags in the
	// head as its own when it hydrates.
	const headDepth = Math.min(
		plan?.depth ?? state.segments.length,
		...catches.filter((mark) => mark.segments === state.segments).map((mark) => mark.depth),
	);
	const documentHead = documentTags(state.segments.slice(0, Math.max(headDepth, 0)));
	// Why: in development, a route error also opens Vite's error overlay, with the code and fix of an
	// `EbiError`. The boundary still renders under it, as it does in production.
	useEffect(() => {
		if (import.meta.env.DEV && routeError?.kind === "error") {
			void import("./dev-overlay.js").then(async ({ showDevOverlay }) =>
				showDevOverlay(routeError),
			);
		}
	}, [routeError]);

	const url = useMemo(() => new URL(state.url, "http://ebi.local"), [state.url]);
	// Why not `location`: that name would hide `window.location`, which the handlers above use. Why
	// frozen: a caller's change must not reach the first view, which hydration reads.
	const routerLocation = useMemo<Location>(
		() =>
			Object.freeze({
				pathname: url.pathname,
				search: url.search,
				hash: url.hash,
				state: null,
				key: url.pathname + url.search,
			}),
		[url],
	);
	// Why frozen: a caller's change to the params must not reach the first view, which hydration reads.
	const leaf = useMemo(
		() => Object.freeze({ ...state.leaf, params: Object.freeze({ ...state.leaf.params }) }),
		[state.leaf],
	);
	const view = useMemo<View>(
		() => ({
			url,
			location: routerLocation,
			segments: state.segments,
			leaf,
			queries: state.queries,
			settles: state.settles,
			plan,
		}),
		[url, routerLocation, state.segments, leaf, state.queries, state.settles, plan],
	);
	const [first] = useState(view);
	// Why `request`: a blocker can stop a `navigate()` call. It is stable, so a hook such as
	// `useFetcher` keeps one value across navigations.
	const router = useMemo<RouterApi>(
		() => ({ view, first, navigation, navigate: request, prefetch, revalidate }),
		[view, first, navigation, request, prefetch, revalidate],
	);

	return (
		<RouterContext value={router}>
			<QueryClientProvider client={client}>
				<CatchContext value={onCatch}>
					<OutletContext value={outletAt(0)}>
						{documentHead}
						{EBI_DYNAMIC_ROUTES ? (
							segmentAt(state.segments[0]?.dynamic, 0, null)
						) : (
							<SegmentAt depth={0} context={null} />
						)}
					</OutletContext>
				</CatchContext>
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

/** The page on screen. */
function useView(): View {
	const view = useViewOf(useContext(RouterContext));
	if (view == null) {
		throw new EbiError({ code: "EBI_NO_ROUTER" });
	}
	return view;
}

export type Location = {
	readonly pathname: string;
	readonly search: string;
	readonly hash: string;
	readonly state: null;
	readonly key: string;
};

/** The global that the bootstrap script sets to its own nonce, before it imports the client entry. */
export const DOCUMENT_NONCE = "__ebiNonce";

/** The nonce of the document on the server. The SSR entry provides it. */
// Why pure: an app that never calls `useNonce` ships none of this.
// oxlint-disable-next-line eslint/no-inline-comments -- the bundler reads this annotation only inline.
export const NonceContext = /* @__PURE__ */ createContext<string | undefined>(undefined);

/**
 * The nonce of the document in the browser: the one that the bootstrap script stored before it
 * imported the client entry. Not a query for any `script[nonce]`: raw HTML can put a script with
 * another nonce before ebi's scripts. On the server the global is not set.
 */
function documentNonce(): string | undefined {
	const value: unknown = Reflect.get(globalThis, DOCUMENT_NONCE);
	return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * The CSP nonce of the document, for an inline script that a client component renders, such as the
 * theme script of a client root layout. It is the value of `nonce()` from `@ngrok/ebi/server`: in a
 * prerender a placeholder that each request of a PPR shell fills in, and `undefined` when the host
 * sends no nonce. In the browser it is the nonce of the document.
 *
 * Give it only to a `nonce` prop. Do not branch on it: in a prerender it is the placeholder, so a
 * branch renders as with a nonce, also for a request that has none.
 *
 * @example
 * <script nonce={useNonce()}>{themeScript}</script>
 */
export function useNonce(): string | undefined {
	return use(NonceContext) ?? documentNonce();
}

/**
 * The current location. Why the router owns the object: it stays the same between renders of one
 * navigation, as in React Router, so a component can compare it with a stored location during render.
 */
export function useLocation(): Location {
	return useView().location;
}

export function useSearchParams(): [
	URLSearchParams,
	(next: URLSearchParams | Record<string, string>) => void,
] {
	const { navigate } = useRouter();
	const { url } = useView();
	// Why a copy: a caller can change it in place, as React Router allows, and the view must not change.
	const params = useMemo(() => new URLSearchParams(url.search), [url]);
	return [
		params,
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
export function useParams<Path extends RoutePath = RoutePath>(): Readonly<PathParams<Path>> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the router matched the page by this pattern, so it has these params.
	return useView().leaf.params as PathParams<Path>;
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
	const { url, leaf } = useView();
	const page = routesById.get(leaf.id);
	const search = url.search;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `routeSearch` validated the params with this page's schema.
	return useMemo(
		() => (page == null ? searchRecord(search) : routeSearch(page, search)),
		[page, search],
	) as SearchOutput<Path>;
}

export function useNavigation(): Navigation {
	const { navigation } = useRouter();
	// Why the reader's own view: an island that keeps the document's first page must not read the
	// next page's `idle`.
	const view = useView();
	const current = useStore(navigation);
	// Why: the store reaches `idle` only in the commit's layout effect. The page's own render must
	// read `idle` already, so a part that waits for `idle` suspends in the transition, and the old
	// page stays (#98). An urgent render reads the view on screen, so it still reads the pending state.
	return view.settles != null && view.settles === opOf.get(current) ? IDLE : current;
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

/**
 * Whether a view transition runs from or to `to`, a path that starts with `/`, such as to give the image of a list item and the
 * image of its page one `view-transition-name`. Only a navigation with `viewTransition` runs one.
 *
 * @example
 * const moving = useViewTransitionState(href);
 * <img style={{ viewTransitionName: moving ? "photo" : undefined }} />
 */
export function useViewTransitionState(to: string): boolean {
	const paths = useStore(transitionPaths);
	if (paths == null) {
		return false;
	}
	const { pathname } = new URL(to, location.href);
	return [paths.from, paths.to].some((path) => new URL(path, location.href).pathname === pathname);
}

/** Prefetches a path's segments and queries, as hover intent does. */
export function usePrefetch(): (to: string) => void {
	return useRouter().prefetch;
}

type NavLinkProps = Omit<ComponentProps<"a">, "href" | "className"> & {
	to: string;
	className?: string | ((state: NavLinkState) => string);
	end?: boolean;
	/** Show the target in a view transition of the document. See `useViewTransitionState`. */
	viewTransition?: boolean;
};

/** What `NavLink`'s `className` function gets. */
type NavLinkState = { isActive: boolean; isPending: boolean; isTransitioning: boolean };

export function NavLink({
	to,
	className,
	end = false,
	viewTransition = false,
	...rest
}: NavLinkProps): ReactNode {
	const { pathname } = useLocation();
	const isActive = end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
	const isTransitioning = useViewTransitionState(to) && viewTransition;
	return (
		<a
			href={to}
			aria-current={isActive ? "page" : undefined}
			data-view-transition={viewTransition ? "" : undefined}
			className={
				typeof className === "function"
					? className({ isActive, isPending: false, isTransitioning })
					: className
			}
			{...rest}
		/>
	);
}

// ---------- route data hooks ----------

export type UIMatch = {
	id: string;
	pathname: string;
	params: Readonly<Params>;
	data: unknown;
	loaderData: unknown;
	handle: unknown;
};

/**
 * Each segment of the current page, outermost first, with its loader data and `handle`. A server
 * route's `handle` comes in the payload as a client reference; a client route's comes from its module.
 * Why `settled`: a module that failed to load has no `handle`, and its error must not throw in a
 * boundary's fallback that reads the matches.
 */
export function useMatches(): UIMatch[] {
	const { url, segments, leaf } = useView();
	const matches = segments.map((segment) => ({
		id: segment.id,
		pathname: url.pathname,
		params: leaf.params,
		data: segment.data,
		loaderData: segment.data,
		handle:
			typeof routesById.get(segment.id)?.client === "function"
				? use(loadClient(segment.id).settled)?.handle
				: segment.handle,
	}));
	// Why `use`: with no `dynamic` route, the build drops the read.
	if (EBI_DYNAMIC_ROUTES) {
		hideHoleData(matches, segments, readerDepth(use(OutletContext)));
	}
	return matches;
}

/** Removes the data of each hole under the reader from `matches` (see `isHidden`). */
function hideHoleData(matches: UIMatch[], segments: readonly Segment[], depth: number): void {
	for (const [index, match] of matches.entries()) {
		// oxlint-disable-next-line typescript/no-non-null-assertion -- `matches` has one entry for each segment.
		const segment = segments[index]!;
		if (isHidden(segment, index, depth)) {
			match.data = undefined;
			match.loaderData = undefined;
			if (import.meta.env.DEV) {
				// Why not enumerable: a spread or a log of the match must not throw, only a read of the data.
				const get = (): never => {
					throw new EbiError({ code: "EBI_HOLE_DATA_ABOVE", detail: `route \`${segment.id}\`` });
				};
				Object.defineProperty(match, "data", { get, enumerable: false });
				Object.defineProperty(match, "loaderData", { get, enumerable: false });
			}
		}
	}
}

/** The loader data of a route in the current page, by route id, or `undefined`. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the type of that route's loader data.
export function useRouteLoaderData<T = unknown>(id: string): T | undefined {
	const { segments } = useView();
	if (!EBI_DYNAMIC_ROUTES) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type comes from that route's loader, which the Flight payload cannot carry.
		return segments.find((segment) => segment.id === id)?.data as T | undefined;
	}
	const depth = readerDepth(use(OutletContext));
	const index = segments.findIndex((segment) => segment.id === id);
	const segment = segments[index];
	if (segment == null || !isHidden(segment, index, depth)) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type comes from that route's loader, which the Flight payload cannot carry.
		return segment?.data as T | undefined;
	}
	if (import.meta.env.DEV) {
		throw new EbiError({ code: "EBI_HOLE_DATA_ABOVE", detail: `route \`${id}\`` });
	}
	return undefined;
}

/**
 * Whether the loader data of the segment at `index` is hidden from a reader in the outlet at
 * `depth`. A `dynamic` segment's data is only for the routes in it: a reader above it, such as a
 * breadcrumb in a layout of the PPR shell, gets `undefined` on the server and in the browser. Why:
 * the shell's HTML is the build's, with no such data, and hydration must render the same. In
 * development, a read of it from above throws `EBI_HOLE_DATA_ABOVE`.
 */
/** The depth of the route that reads data: a boundary's outlet has no child, so its depth is past it. */
function readerDepth({ depth, reader = depth }: { depth: number; reader?: number }): number {
	return reader;
}

function isHidden(segment: Segment, index: number, depth: number): boolean {
	return EBI_DYNAMIC_ROUTES && segment.dynamic != null && index >= depth;
}

type FetcherState = {
	state: Fetcher<unknown>["state"];
	formAction?: string;
	data?: unknown;
	/** The route error of a failed action, which the nearest route boundary renders. */
	error?: { value: unknown };
};

export type Fetcher<T> = {
	state: "idle" | "submitting" | "loading";
	formAction: string | undefined;
	data: T | undefined;
	submit: (
		body: FormData | Record<string, string>,
		options?: { action?: string; method?: string },
	) => void;
	/**
	 * Loads a resource route's data with a GET, with no navigation, into `data`: JSON when the
	 * response is JSON, else its text. It aborts the load before it. The function keeps one identity.
	 */
	load: (href: string) => Promise<void>;
	Form: (props: ComponentProps<"form">) => ReactNode;
};

/**
 * Submits to a route's action without a navigation, as React Router's `useFetcher` does. The page
 * stays; `data` holds the action's result. A redirect from the action navigates.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the type of the action's data.
export function useFetcher<T = unknown>(): Fetcher<T> {
	fetcherReloads ??= {
		reload: reloadLoaded,
		start: startFetcherReloads,
	};
	const { navigate, revalidate } = useRouter();
	const { url } = useView();
	/**
	 * Loads the page's data again after a mutation, also after a navigation on its way. Its error goes
	 * to the console, not to the fetcher.
	 */
	const reload = useCallback(async (): Promise<void> => {
		try {
			await revalidate({ required: true });
		} catch (error) {
			reportError(error);
		}
	}, [revalidate]);
	// Why a ref: `Form` keeps one component type, so `submit` cannot depend on the page. It sends to
	// the page that this component shows, which can differ from the address bar during a navigation.
	const shownUrl = useRef(url);
	// Why an insertion effect: it runs before each layout effect, so a child that submits from its
	// own layout effect sends to the new page.
	useInsertionEffect(() => {
		shownUrl.current = url;
	}, [url]);
	const [state, setState] = useState<FetcherState>({ state: "idle" });
	// Why: a newer submit or load owns the fetcher, so the answer of an older one changes nothing.
	const latest = useRef(0);
	/** The load on its way. A newer call aborts it, and so does an unmount. */
	const loading = useRef<AbortController | undefined>(undefined);
	/** The URL of the last load, while no submit replaced it. An action loads it again. */
	const loaded = useRef<string | undefined>(undefined);
	useEffect(
		() => () => {
			loading.current?.abort();
		},
		[],
	);
	/** Loads `href`, from `started` when a mutation already sent its GET. */
	const run = useCallback(async (href: string, started?: StartedLoad): Promise<void> => {
		const page = new URL(shownUrl.current.pathname + shownUrl.current.search, location.origin);
		const from = page.pathname + page.search;
		const target = new URL(href, page);
		const path = target.pathname + target.search;
		if (target.origin !== location.origin || !isResource(path)) {
			throw new EbiError({ code: "EBI_FETCHER_LOAD_TARGET", detail: path });
		}
		loaded.current = target.href;
		loading.current?.abort();
		const abort = started?.abort ?? new AbortController();
		loading.current = abort;
		latest.current += 1;
		const sent = latest.current;
		setState((current) => ({ state: "loading", data: current.data }));
		let next: FetcherState;
		try {
			const response = await (started?.response ??
				fetch(target, { signal: abort.signal, redirect: "manual" }));
			// A redirect, such as to a login page after the session ended: the document follows it. Why the
			// checks: a newer call owns the fetcher, and a page that the visitor went to stays.
			if (response.type === "opaqueredirect") {
				const owns = !abort.signal.aborted && sent === latest.current;
				if (owns && !leftPage(from)) {
					loadDocument(target.href);
				} else if (owns) {
					setState((current) => ({ state: "idle", data: current.data }));
				}
				return;
			}
			const type = response.headers.get("content-type") ?? "";
			const body: unknown = await (/[/+]json\b/u.test(type) ? response.json() : response.text());
			next = response.ok
				? { state: "idle", data: body }
				: {
						state: "idle",
						error: {
							value: toRouteError({
								kind: "response",
								status: response.status,
								statusText: response.statusText,
								data: body,
							}),
						},
					};
		} catch (error) {
			if (abort.signal.aborted) {
				return;
			}
			next = { state: "idle" };
			reportError(error);
		}
		if (sent === latest.current) {
			setState(next);
		}
	}, []);
	const load = useCallback(async (href: string): Promise<void> => run(href), [run]);
	// Why a layout effect: a commit that removes this fetcher removes it from the set before the
	// router's own layout effect reloads the set.
	useLayoutEffect(() => {
		const fetcher: LoadedFetcher = {
			start: () => {
				const href = loaded.current;
				if (href == null) {
					return null;
				}
				const abort = new AbortController();
				const response = fetch(href, { signal: abort.signal, redirect: "manual" });
				// Why: a GET that no reload takes is aborted, and nobody reads its error.
				void response.catch(() => undefined);
				return { href, version: latest.current, response, abort };
			},
			again: async (started) => {
				const href = loaded.current;
				// Why not an early GET after a newer load or submit: that one's answer is newer.
				const fresh = started?.href === href && started?.version === latest.current;
				if (started != null && !fresh) {
					started.abort.abort();
				}
				if (href != null) {
					await run(href, fresh ? started : undefined).catch(reportError);
				}
			},
		};
		loadedFetchers.add(fetcher);
		return () => {
			loadedFetchers.delete(fetcher);
			earlyLoads?.loads.get(fetcher)?.abort.abort();
			earlyLoads?.loads.delete(fetcher);
		};
	}, [run]);
	const submit = useCallback(
		(body: FormData | Record<string, string>, options: { action?: string } = {}): void => {
			// Why the page as the base: a relative action belongs to the page that this component shows.
			const page = new URL(shownUrl.current.pathname + shownUrl.current.search, location.origin);
			const action = new URL(options.action ?? page.href, page);
			const form = body instanceof FormData ? body : new FormData();
			if (!(body instanceof FormData)) {
				for (const [name, value] of Object.entries(body)) {
					form.append(name, value);
				}
			}
			const formAction = action.pathname + action.search;
			// Why not the error: a new submit starts over, so its answer decides what shows.
			setState((current) => ({ state: "submitting", formAction, data: current.data }));
			loading.current?.abort();
			loaded.current = undefined;
			latest.current += 1;
			const sent = latest.current;
			const from = page.pathname + page.search;
			// Why a write until its reload is asked for: a form submit sends after it, so the submit's
			// answer carries that reload and shows last.
			const done = startWrite();
			const owe = async (): Promise<void> => {
				const reloaded = reload();
				done();
				await reloaded;
			};
			void fetchPayload(action, {
				method: "POST",
				body: form,
				headers: { "x-ebi": "action", "x-ebi-fetcher": "1" },
			})
				.then(async (payload) => {
					forgetPages();
					const owns = sent === latest.current;
					// Why before the check: a newer submit owns the fetcher's data, but this action changed
					// the page all the same. Its redirect no longer counts, so the page loads in place.
					if (!owns) {
						if (changedData(payload)) {
							await owe();
						}
						return null;
					}
					const failed = payload.segments.find((segment) => segment.error != null)?.error;
					if (failed != null) {
						setState({ state: "idle", formAction, error: { value: toRouteError(failed) } });
						return null;
					}
					// Why: the visitor went to another page during the POST, so its redirect does not
					// leave that page or its blocker's draft. The action ran, so the page loads again.
					if (payload.redirect != null && leftPage(from)) {
						setState({ state: "loading", formAction, data: payload.actionData });
						await owe();
						if (sent === latest.current) {
							setState({ state: "idle", formAction, data: payload.actionData });
						}
						return null;
					}
					if (payload.redirect != null) {
						setState({ state: "idle", formAction, data: payload.actionData });
						if (payload.reload === true) {
							loadDocument(payload.redirect);
						} else {
							const to = payload.redirect;
							// Why: the redirect's page loads the fetchers that it keeps.
							oweFetchers(latestNavigation + 1, to);
							// Why fresh: the layouts on screen are from before the action.
							unguarded(() => {
								navigate(to, { fresh: true });
							});
						}
						return null;
					}
					// A 4xx or 5xx from `data()` changed nothing, so the page stays, as in React Router.
					if (payload.revalidate !== true) {
						setState({ state: "idle", formAction, data: payload.actionData });
						return null;
					}
					// Why `loading`, then the page's loaders again: the action can change what the page
					// shows, and the fetcher is idle once the page shows it.
					setState({ state: "loading", formAction, data: payload.actionData });
					await owe();
					if (sent === latest.current) {
						setState({ state: "idle", formAction, data: payload.actionData });
					}
					return null;
				})
				.catch(async (error: unknown) => {
					// Why forget, also for a submit that a newer one replaced: the action can have run.
					if (error instanceof NoPayloadError) {
						forgetPages();
					}
					const owns = sent === latest.current;
					if (!(error instanceof NoPayloadError)) {
						if (owns) {
							setState({ state: "idle", formAction });
							reportError(error);
						}
						return;
					}
					// A 2xx with no Flight body, such as a 204: the action ran, so the page loads again.
					const failed = statusError(error);
					if (failed == null && !loadsDocument(error)) {
						if (owns) {
							setState((current) => ({ state: "loading", formAction, data: current.data }));
						}
						await owe();
						if (sent === latest.current) {
							setState({ state: "idle", formAction });
						}
						return;
					}
					// Why the status: a redirect (0) can follow a write, as a bare 303 does; a 401 ran nothing.
					const ran = error.status === 0;
					// The visitor went to another page during the POST, or a newer submit owns the fetcher:
					// the document stays, and a redirect's write loads the page again.
					if (!owns || (loadsDocument(error) && leftPage(from))) {
						if (ran) {
							await owe();
						}
						if (sent === latest.current) {
							setState({ state: "idle", formAction });
						}
						return;
					}
					setState({ state: "idle", formAction });
					// The session ended, or middleware redirected: a document load of the action's target
					// gets the server's answer, such as a redirect to its login page.
					if (loadsDocument(error)) {
						loadDocument(action.href);
						return;
					}
					// An error status renders the nearest route boundary, as an action's thrown error does.
					if (failed != null) {
						setState({ state: "idle", formAction, error: { value: toRouteError(failed) } });
					}
				})
				.finally(done);
		},
		[navigate, reload],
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
							// Why the attributes: the browser resolves `form.action` against the address
							// bar, which can show the next page during a navigation.
							const raw =
								submitter?.hasAttribute("formaction") === true
									? submitter.getAttribute("formaction")
									: element.getAttribute("action");
							// Why the base: a page with `<base href>` resolves a relative action against it.
							const base = document.querySelector("base[href]") == null ? null : document.baseURI;
							if (raw == null || raw === "") {
								submit(new FormData(element, submitter));
							} else {
								submit(new FormData(element, submitter), {
									action: base == null ? raw : new URL(raw, base).href,
								});
							}
						}}
					/>
				);
			},
		[submit],
	);
	// Why a throw: as in React Router, an action's error renders the nearest route boundary.
	if (state.error != null) {
		throw state.error.value;
	}
	return {
		state: state.state,
		formAction: state.formAction,
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type comes from the action, which the Flight payload cannot carry.
		data: state.data as T | undefined,
		submit,
		load,
		Form,
	};
}

/** A value that `JSON.stringify` writes as it is. */
export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };

/**
 * What `useSubmit()` sends: form fields, no body, or, with `encType: "application/json"`, any JSON
 * value. With `encType: "text/plain"`, a string.
 */
export type SubmitTarget = FormData | URLSearchParams | JsonValue;

/** How `useSubmit()` sends, as React Router's options. A GET navigates; a POST runs the action. */
export type SubmitOptions = {
	method?: string;
	action?: string;
	encType?: string;
	replace?: boolean;
	preventScrollReset?: boolean;
};

const FORM_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data"]);
const RAW_TYPES = new Set(["application/json", "text/plain"]);

/**
 * Whether `useSubmit()` can send this. Why: a JSON or text body has no form, so only the router
 * sends it, and a GET has no body.
 */
function sendable({
	method,
	encType,
	routed,
}: {
	method: string;
	encType: string;
	routed: boolean;
}): boolean {
	if (method === "get") {
		return FORM_TYPES.has(encType);
	}
	return method === "post" && (FORM_TYPES.has(encType) || (RAW_TYPES.has(encType) && routed));
}

/** The text of a form field: a JSON value that is not a string is written as JSON. */
function fieldText(value: JsonValue): string {
	return typeof value === "string" ? value : JSON.stringify(value);
}

/** The body of a `useSubmit()` call: a JSON or text `Blob`, or form fields. */
function submitBody(target: SubmitTarget, encType: string): FormData | Blob {
	if (RAW_TYPES.has(encType)) {
		const text =
			encType === "text/plain" && typeof target === "string" ? target : JSON.stringify(target);
		return new Blob([text], { type: encType });
	}
	const body = new FormData();
	if (target instanceof FormData || target instanceof URLSearchParams) {
		for (const [name, value] of target) {
			body.append(name, value);
		}
		return body;
	}
	if (target != null && typeof target === "object" && !Array.isArray(target)) {
		for (const [name, value] of Object.entries(target)) {
			body.append(name, fieldText(value));
		}
	}
	return body;
}

/**
 * Posts the fields with a form of the document, for a URL that the router does not render. Why the
 * `formdata` event and no inputs: an input drops line breaks, and a field named `submit` hides the
 * form's method. The browser encodes the entries as `encType` says, so a file is its name in a URL
 * encoding.
 */
function nativeSubmit(action: URL, body: FormData, encType: string): void {
	const form = document.createElement("form");
	form.method = "post";
	form.action = action.href;
	form.enctype = encType;
	form.hidden = true;
	form.addEventListener("formdata", ({ formData }) => {
		for (const [name, value] of body) {
			formData.append(name, value);
		}
	});
	document.body.append(form);
	leaving = true;
	form.submit();
	form.remove();
}

/**
 * Submits form fields from code, as React Router's `useSubmit` does. A POST is the router's form
 * submit: a blocker can stop it, its action runs, and its page commits. A GET navigates to the action
 * with the fields as the search. The promise ends when the POST's submit ends.
 *
 * @example
 * const submit = useSubmit();
 * await submit({ intent: "verify", code }, { method: "post" });
 */
export function useSubmit(): (target: SubmitTarget, options?: SubmitOptions) => Promise<void> {
	const { navigate } = useRouter();
	const { url } = useView();
	// Why a ref: the function keeps one identity, and it submits to the page that this component shows.
	const shownUrl = useRef(url);
	useInsertionEffect(() => {
		shownUrl.current = url;
	}, [url]);
	return useCallback(
		async (target: SubmitTarget, options: SubmitOptions = {}): Promise<void> => {
			const method = (options.method ?? "get").toLowerCase();
			const encType = options.encType ?? "application/x-www-form-urlencoded";
			const page = new URL(shownUrl.current.pathname + shownUrl.current.search, location.origin);
			const action = new URL(options.action ?? page.href, page);
			const routed =
				action.origin === location.origin && !isResource(action.pathname + action.search);
			if (!sendable({ method, encType, routed })) {
				throw new EbiError({ code: "EBI_SUBMIT_UNSUPPORTED", detail: `${method} ${encType}` });
			}
			const body = submitBody(target, encType);
			// The action reads a JSON or text body with `request.json()` or `request.text()`, as in React Router.
			let sent: SubmitBody = body;
			if (!(body instanceof Blob)) {
				// Why the file's name: a URL encoding sends that, as a form does.
				const encoded = new URLSearchParams(
					[...body].map(([name, value]) => [name, typeof value === "string" ? value : value.name]),
				);
				if (method === "get") {
					action.search = encoded.toString();
					navigate(action.pathname + action.search + action.hash, {
						replace: options.replace === true,
						preventScrollReset: options.preventScrollReset,
					});
					return;
				}
				if (!routed) {
					nativeSubmit(action, body, encType);
					return;
				}
				sent = encType === "multipart/form-data" ? body : encoded;
			}
			if (submitForm == null) {
				await submitReady;
			}
			await submitForm?.(action, sent);
		},
		[navigate],
	);
}

export type Revalidator = {
	/** `loading` while a `revalidate()` call waits for the server. */
	state: "idle" | "loading";
	/** Runs the loaders of the page on screen again, with no navigation. A newer call cancels an older one. */
	revalidate: () => Promise<void>;
};

/**
 * Runs the loaders of the page on screen again, as React Router's `useRevalidator` does: for a retry
 * button, or to poll. The page's layouts and its leaf get one request; client routes keep their data.
 *
 * @example
 * const { revalidate, state } = useRevalidator();
 * <button disabled={state === "loading"} onClick={() => void revalidate()}>Retry</button>
 */
export function useRevalidator(): Revalidator {
	const { revalidate: run } = useRouter();
	// Why a wrapper: a click handler passes its event, which must not ask for a mutation's reload. Why
	// on `run`: it is stable, so an effect that depends on `revalidate` runs once, as in React Router.
	const revalidate = useCallback(async () => run(), [run]);
	return { revalidate, state: useStore(revalidation) };
}

/** Navigates when it renders, as React Router's `<Navigate>` does. */
export function Navigate({ to, replace = false }: { to: string; replace?: boolean }): null {
	const { navigate, view } = useRouter();
	// Why: a guard that hydrates after a navigation renders first with the document's first page.
	// It renders again with the current page, and only that render decides. Why a boolean: the guard
	// navigates once, not again on each later commit.
	const rendered = useView();
	const pinned = useStore(pinnedReaders);
	const ready = rendered === view && pinned === 0;
	useEffect(() => {
		if (ready) {
			navigate(to, { replace });
		}
	}, [navigate, ready, to, replace]);
	return null;
}
