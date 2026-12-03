"use client";
// The client router: a segment cache, intent prefetch, TanStack Query seeding, and form submits.
// It also renders on the server (ssr environment) for the first HTML.
// Why a virtual module: it is TanStack Query when the app uses it, and a stub with no query-core when not.
import { QueryClient, QueryClientProvider, useQueryClient } from "virtual:ebi/query";
import {
	createContext,
	startTransition,
	use,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import type { ComponentProps, ComponentType, ReactNode } from "react";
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

// ---------- segment cache ----------

type CacheEntry = { segment: Segment; partial: boolean; at: number; ttl: number };
const cache = new Map<string, CacheEntry>();
/** Running work for each segment key, with the path that started it. */
const inflight = new Map<string, { path: string; work: Promise<Redirect | undefined> }>();

/** The newest navigation. Only it commits, so a slow older navigation cannot render over a newer one. */
let latestNavigation = 0;
/** The URL of the pending navigation that adds a history entry, if any. A dev refresh goes there. */
let pendingHref: string | null = null;
/** The router started a document load, so this page is leaving. It then prefetches nothing. */
let leaving = false;
/** The number of dev updates so far. A response to a request from before the last update is dropped. */
let generation = 0;
const DYNAMIC_TTL = 30_000;

function isFresh(entry: CacheEntry | undefined): entry is CacheEntry {
	return entry != null && Date.now() - entry.at < entry.ttl;
}

async function fetchStatic(key: string): Promise<boolean> {
	// Why `manual`: a prefetch must not follow auth middleware's redirect to a login page.
	const response = await fetch(segmentFile(key, { directory: segmentDirectory }), {
		redirect: "manual",
	});
	if (!response.ok) {
		return false;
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
	cache.set(key, { segment, partial, at: Date.now(), ttl: Infinity });
	return true;
}

/** A loader's redirect. `document`: load the target as a document, as `redirectDocument` asks. */
type Redirect = { to: string; document: boolean };

/** Fetches the segments the client lacks in one request. Returns a redirect, if any. */
async function fetchDynamic(path: string, keys: readonly string[]): Promise<Redirect | undefined> {
	const query = keys.map((key) => encodeURIComponent(key)).join(",");
	const url = `/_ebi/rsc?path=${encodeURIComponent(path)}&keys=${query}`;
	const sentAt = generation;
	const payload = await fetchPayload(url, { headers: { accept: "text/x-component" } });
	// Why no document load here: a prefetch gets the redirect too, and only a click follows it.
	if (payload.redirect != null) {
		return { to: payload.redirect, document: payload.reload === true };
	}
	// The old code's output: it must not replace the output of a request after the update.
	if (sentAt !== generation) {
		return undefined;
	}
	for (const segment of payload.segments) {
		// A segment with a route error is not cached: the next visit tries again.
		const ttl = segment.error == null ? DYNAMIC_TTL : 0;
		cache.set(segment.key, { segment, partial: false, at: Date.now(), ttl });
	}
	return undefined;
}

/** A prerendered segment from its static file, else from the server. */
async function fetchSegment(path: string, key: string): Promise<Redirect | undefined> {
	return (await fetchStatic(key)) ? undefined : fetchDynamic(path, [key]);
}

/** Records running work for its keys, so a click joins a hover's request instead of starting one. */
async function track(
	path: string,
	keys: readonly string[],
	work: Promise<Redirect | undefined>,
): Promise<Redirect | undefined> {
	const settled = work.finally(() => {
		for (const key of keys) {
			// Why the check: after a dev update, a newer request can hold the key.
			if (inflight.get(key)?.work === settled) {
				inflight.delete(key);
			}
		}
	});
	for (const key of keys) {
		inflight.set(key, { path, work: settled });
	}
	return settled;
}

/** Whether a path is a resource route, which the browser loads as a document. */
function isResource(path: string): boolean {
	return findMatches(path)?.at(-1)?.route.kind === "resource";
}

/** Fills the cache for a path. Intent prefetch and navigation share it. Returns a redirect target, if any. */
async function load(path: string): Promise<Redirect | undefined> {
	const matches = findMatches(path);
	const leaf = matches?.at(-1);
	// A resource has no segment to cache, so a prefetch of it does nothing.
	if (matches == null || leaf == null || leaf.route.kind === "resource") {
		return undefined;
	}
	// A prerendered page's layouts have static files; so does the page itself when it has no params.
	const hasFile = (match: Match): boolean =>
		leaf.route.prerender === true &&
		(match !== leaf || (Object.keys(leaf.params).length === 0 && !match.key.includes("?")));
	const modules: Promise<ClientModule>[] = [];
	const fetches: Promise<Redirect | undefined>[] = [];
	const dynamicKeys: string[] = [];
	for (const match of matches) {
		// Why only the same path's request: another page's request for a shared layout can end in
		// that page's redirect or error, and then gives this page no segment.
		const running = inflight.get(match.key);
		if (match.route.client != null) {
			modules.push(loadClient(match.route.id));
		} else if (running?.path === path) {
			fetches.push(running.work);
		} else if (isFresh(cache.get(match.key))) {
			// Cached: nothing to fetch.
		} else if (hasFile(match)) {
			fetches.push(track(path, [match.key], fetchSegment(path, match.key)));
		} else {
			dynamicKeys.push(match.key);
		}
	}
	if (dynamicKeys.length > 0) {
		fetches.push(track(path, dynamicKeys, fetchDynamic(path, dynamicKeys)));
	}
	await Promise.all(modules);
	const redirects = await Promise.all(fetches);
	return redirects.find((target) => target != null);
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
	// Why: an older navigation must not replace this document load.
	latestNavigation += 1;
	pendingHref = null;
	// Why: the page stays until the next one answers, and an intent timer, such as from the click's
	// focus, must not fetch again in that time.
	leaving = true;
	location.assign(target.href);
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

type View = {
	segments: Segment[];
	leaf: Payload["leaf"];
	/** Keys of segments shown from a static shell whose holes still need a fetch. */
	partial: string[];
	/** A segment is past its time to live. */
	stale: boolean;
};

/** The page for a path from the cache alone, or `undefined` when a segment is missing. */
function viewFromCache(path: string): View | undefined {
	const matches = findMatches(path);
	const leaf = matches?.at(-1);
	if (matches == null || leaf == null) {
		return undefined;
	}
	const view: View = {
		segments: [],
		leaf: { id: leaf.route.id, params: leaf.params },
		partial: [],
		stale: false,
	};
	for (const match of matches) {
		if (match.route.client == null) {
			const entry = cache.get(match.key);
			if (entry == null) {
				return undefined;
			}
			view.stale ||= !isFresh(entry);
			if (entry.partial) {
				view.partial.push(match.key);
			}
			view.segments.push(entry.segment);
		} else {
			view.segments.push({
				id: match.route.id,
				key: match.key,
				element: <ClientRoute id={match.route.id} params={match.params} />,
			});
		}
	}
	return view;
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

const OutletContext = createContext<{
	segments: Segment[];
	depth: number;
	queries?: Payload["queries"];
	/** Where the payload's route error renders, if it has one. */
	plan?: ErrorPlan | undefined;
}>({ segments: [], depth: 0 });

/** Thrown on the server to hand a boundary to the client. Its digest keeps it out of the error logs. */
export const CLIENT_RENDER_DIGEST = "ebi-client-render";
const CLIENT_RENDER = Object.assign(new Error(CLIENT_RENDER_DIGEST), {
	digest: CLIENT_RENDER_DIGEST,
});

const seeded = new WeakSet<readonly QueryEntry[]>();
function seed(client: QueryClient, entries: readonly QueryEntry[]): void {
	if (seeded.has(entries)) {
		return;
	}
	seeded.add(entries);
	for (const entry of entries) {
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
		const client = useQueryClient();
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
			seed(client, entries);
		}
		const content = (
			<OutletContext
				key={isLeaf ? segment.key : segment.id}
				value={{ ...outlet, depth: depth + 1 }}
			>
				{
					// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Flight decodes the element; the core types it `unknown` because it imports no React.
					segment.element as ReactNode
				}
			</OutletContext>
		);
		// Why the top segment too: with no route boundary, an error in the browser shows ebi's error page.
		if (segment.boundary == null && depth > 0) {
			return content;
		}
		return (
			<RouteErrorBoundary
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Flight decodes the client reference to the component.
				fallback={segment.boundary as ComponentType | undefined}
				// Why the segments: each commit, such as a navigation or a dev refresh, makes a new list.
				resetKey={outlet.segments}
			>
				{content}
			</RouteErrorBoundary>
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

/** How long a document segment stays fresh: a layout or a prerendered page for good, a page for a while, an error not at all. */
function initialTtl({
	segment,
	prerendered,
	isLeaf,
}: {
	segment: Segment;
	prerendered: boolean;
	isLeaf: boolean;
}): number {
	if (segment.error != null) {
		return 0;
	}
	return prerendered || !isLeaf ? Infinity : DYNAMIC_TTL;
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

/** The router root. The ssr and browser entries render it with the document's payload. */
export function Router({ initial }: { initial: Payload }): ReactNode {
	const [client] = useState(() =>
		isBrowser ? (browserQueryClient ??= createQueryClient()) : createQueryClient(),
	);
	const [state, setState] = useState<State>(() => {
		if (isBrowser) {
			const leaf = initial.segments.at(-1);
			for (const segment of initial.segments) {
				const prerendered = routesById.get(segment.id)?.prerender === true;
				cache.set(segment.key, {
					segment,
					partial: false,
					at: Date.now(),
					ttl: initialTtl({ segment, prerendered, isLeaf: segment === leaf }),
				});
			}
		}
		return {
			url: initial.url,
			segments: initial.segments,
			leaf: initial.leaf,
			queries: initial.queries,
		};
	});
	const [navigation, setNavigation] = useState<Navigation>({ state: "idle" });

	const navigate = useCallback(
		async (to: string, { replace = false, pop = false } = {}): Promise<void> => {
			const target = new URL(to, location.href);
			// Another origin, such as the login page of a redirect: the router has no routes for it.
			// Why the scheme too: a `blob:` URL can have this origin, and `loadDocument` refuses it.
			if (target.origin !== location.origin || !target.protocol.startsWith("http")) {
				loadDocument(target.href);
				return;
			}
			const path = target.pathname + target.search;
			if (isResource(path)) {
				if (replace) {
					location.replace(target.href);
				} else {
					location.assign(target.href);
				}
				return;
			}
			const id = ++latestNavigation;
			pendingHref = pop ? null : target.href;
			prefetchQueries(path, client);
			let view = viewFromCache(path);
			if (view == null || view.stale) {
				setNavigation({ state: "loading", location: path });
				let redirect: Redirect | undefined;
				try {
					redirect = await load(path);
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
				if (redirect != null) {
					await follow(redirect);
					return;
				}
				view = viewFromCache(path);
				if (view == null) {
					loadDocument(target.href);
					return;
				}
			} else {
				// Client route modules: a prefetch loaded them, else the transition waits for them.
				void load(path).catch(ignore);
			}
			pendingHref = null;
			if (!pop) {
				history[replace ? "replaceState" : "pushState"](null, "", target.href);
			}
			const committed = view;
			startTransition(() => {
				setNavigation({ state: "idle" });
				setState({ url: path, segments: committed.segments, leaf: committed.leaf });
			});
			if (!pop) {
				globalThis.scrollTo(0, 0);
			}
			// A partial (PPR) segment rendered at once from its static shell; now fill its holes.
			if (committed.partial.length > 0) {
				await fillHoles(committed.partial);
			}

			async function follow(redirect: Redirect): Promise<void> {
				if (redirect.document) {
					loadDocument(redirect.to);
				} else {
					await navigate(redirect.to, { replace: true });
				}
			}

			async function fillHoles(keys: readonly string[]): Promise<void> {
				let redirect: Redirect | undefined;
				try {
					redirect = await fetchDynamic(path, keys);
				} catch {
					// The holes failed, such as on a 401: a document load gets the server's answer.
					if (id === latestNavigation) {
						loadDocument(target.href);
					}
					return;
				}
				if (redirect != null) {
					if (id === latestNavigation) {
						await follow(redirect);
					}
					return;
				}
				const filled = viewFromCache(path);
				if (filled != null) {
					startTransition(() => {
						setState((current) =>
							current.url === path ? { ...current, segments: filled.segments } : current,
						);
					});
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
			prefetchQueries(path, client);
			void load(path).catch(ignore);
		},
		[client],
	);

	useEffect(() => {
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
				pending = null;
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
				setNavigation({ state: "idle" });
				if (payload.reload === true) {
					loadDocument(payload.redirect);
					return;
				}
				await navigate(payload.redirect);
				return;
			}
			startTransition(() => {
				setNavigation({ state: "idle" });
				setState((current) => ({
					...current,
					segments: [...current.segments.slice(0, -1), ...payload.segments],
				}));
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
			void navigate(location.href, { pop: true });
		};
		document.addEventListener("mouseover", arm, { passive: true });
		document.addEventListener("focusin", arm);
		document.addEventListener("touchstart", arm, { passive: true });
		document.addEventListener("mouseout", disarm, { passive: true });
		document.addEventListener("click", onClick);
		document.addEventListener("submit", onSubmit);
		globalThis.addEventListener("popstate", onPop);
		globalThis.addEventListener("pageshow", onPageShow);
		return () => {
			document.removeEventListener("mouseover", arm);
			document.removeEventListener("focusin", arm);
			document.removeEventListener("touchstart", arm);
			document.removeEventListener("mouseout", disarm);
			document.removeEventListener("click", onClick);
			document.removeEventListener("submit", onSubmit);
			globalThis.removeEventListener("popstate", onPop);
			globalThis.removeEventListener("pageshow", onPageShow);
		};
	}, [navigate, prefetch]);

	// Why: in development, plugin-rsc sends `rsc:update` after a server module changes, and the routes
	// module sends `ebi:routes` after the routes file changes. The router fetches the page's server
	// segments again and renders them in place, so client state and the Query cache stay.
	useEffect(() => {
		const hot = import.meta.hot;
		if (hot == null) {
			return;
		}
		const refresh = (): void => {
			// Why `inflight` too: a request that started before the edit has the old code's output.
			generation += 1;
			cache.clear();
			inflight.clear();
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

	const url = useMemo(() => new URL(state.url, "http://ebi.local"), [state.url]);
	// Why not `location`: that name would hide `window.location`, which the handlers above use.
	const routerLocation = useMemo<Location>(
		() => ({
			pathname: url.pathname,
			search: url.search,
			hash: url.hash,
			state: null,
			key: url.pathname + url.search,
		}),
		[url],
	);
	const api = useMemo<RouterApi>(
		() => ({
			url,
			location: routerLocation,
			segments: state.segments,
			leaf: state.leaf,
			navigation,
			navigate: (to, options) => {
				void navigate(to, options);
			},
			prefetch,
		}),
		[url, routerLocation, state.segments, state.leaf, navigation, navigate, prefetch],
	);

	return (
		<RouterContext value={api}>
			<QueryClientProvider client={client}>
				<OutletContext
					value={{
						segments: state.segments,
						depth: 0,
						queries: state.queries,
						plan,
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
