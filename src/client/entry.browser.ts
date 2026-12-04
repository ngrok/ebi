// The browser runtime that every page loads. It has no React. It navigates by swapping in the
// server's HTML for the target page, and it boots React only when the page needs it: the server's
// boot probe writes the mode into the document (`src/server/probe.ts`).
//
// Why window listeners: the React router listens on `document`, which runs first. Once React runs,
// it prevents the default action of each click it handles, and this runtime steps aside.

/** How long a pointer rests on a link before the runtime prefetches it. The React router uses the same. */
const INTENT_MS = 65;

let booting: Promise<unknown> | undefined;
let booted = false;
/** The most pages that the page on screen prefetches, and the most bytes that idle prefetch reads in one page load. */
const AHEAD_MAX = 10;
const IDLE_BYTES = 50_000;

/**
 * The pages that the page on screen prefetched, by href. The click that reads one takes it, and a
 * navigation aborts and drops the rest. Why not a cache: each prefetch belongs to the page that
 * made it, so no page outlives the visit that wanted it.
 */
const ahead = new Map<string, { page: Promise<Page | null>; abort: AbortController }>();
/** The bytes that idle prefetch read since the document loaded. */
let idleBytes = 0;
let navigating = false;

/** The page's boot mode: the highest marker in the document. Exported for tests. */
export function bootMode(): number {
	let mode = 0;
	for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="ebi-boot"]')) {
		mode = Math.max(mode, Number(meta.content));
	}
	return mode;
}

/**
 * Loads the boot chunk as a module script. Why not `import()`: Vite wraps each `import()` in its
 * preload helper, about 1 KB that each page would load. The Vite plugin writes the chunk's URL here.
 */
async function importBoot(): Promise<unknown> {
	const script = document.createElement("script");
	script.type = "module";
	script.src = "__EBI_BOOT__";
	script.nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";
	const loaded = new Promise((resolve, reject) => {
		script.addEventListener("load", resolve);
		script.addEventListener("error", reject);
	});
	document.head.append(script);
	return loaded;
}

function boot(): void {
	booting ??= importBoot().then(() => {
		booted = true;
		return null;
	});
}

/** The path and query of the page on show. A fragment does not change the page. */
function pageOf(href: string): string {
	const { pathname, search } = new URL(href);
	return pathname + search;
}
let shown = pageOf(location.href);

/** Boots React on the events that make TanStack Query refetch: focus, a visible tab, and reconnect. */
function onWake(): void {
	if (!navigating && bootMode() === 1 && document.visibilityState === "visible") {
		boot();
	}
}

function start(): void {
	const mode = bootMode();
	if (mode === 3) {
		boot();
	} else if (mode === 2) {
		// Why idle: a store's text from the server is right for most visitors, so the boot waits for
		// the page to settle. Why the fallback: Safari has no `requestIdleCallback`.
		if (typeof requestIdleCallback === "function") {
			requestIdleCallback(boot);
		} else {
			setTimeout(boot, 1);
		}
	}
}

function linkOf(event: Event): HTMLAnchorElement | null {
	const anchor = event.target instanceof Element ? event.target.closest("a") : null;
	return anchor != null && navigable(anchor) ? anchor : null;
}

/**
 * Whether the runtime navigates to the link itself: same origin, no target, not a resource, and not
 * a fragment of the page on show, which the browser scrolls to.
 */
function navigable(anchor: HTMLAnchorElement): boolean {
	return !(
		anchor.href === "" ||
		anchor.target !== "" ||
		anchor.hasAttribute("download") ||
		anchor.dataset.reload != null ||
		new URL(anchor.href).origin !== location.origin ||
		isResource(new URL(anchor.href).pathname) ||
		(anchor.hash !== "" && pageOf(anchor.href) === shown)
	);
}

/** Whether a pathname is a resource route's, which answers the browser itself. The server writes the pattern. */
function isResource(pathname: string): boolean {
	const pattern = document.querySelector<HTMLMetaElement>('meta[name="ebi-resources"]')?.content;
	return pattern != null && new RegExp(pattern, "u").test(pathname);
}

/**
 * The build's list of static pages, once it arrives. The server writes its URL in the head. The file
 * name has the build's id, so the HTTP cache serves it after the first page.
 */
let statics: Set<string> | undefined;
let loadingStatics = false;
function loadStatics(): void {
	const url = document.querySelector<HTMLMetaElement>('meta[name="ebi-static"]')?.content;
	if (url == null || loadingStatics) {
		return;
	}
	loadingStatics = true;
	// Why no redirect: auth can redirect each request to a login page, which a fetch in the
	// background must not reach. A redirect is not `ok`, so the list stays empty.
	void (async () => {
		try {
			const response = await fetch(url, { redirect: "manual" });
			statics = new Set(response.ok ? (await response.text()).split("\n") : []);
			prefetchWhenIdle();
		} catch {
			// The endpoint serves each page until a later page load gets the list.
		}
	})();
}

/**
 * Where the runtime fetches a page. A static page comes from the host, as a CDN serves it. Each other
 * page comes from the payload endpoint, which auth middleware already answers as data. Why not the
 * page's own URL: middleware that tells a document from an asset by `Sec-Fetch-Dest` sees a fetch as
 * an asset, and a script cannot set that header.
 */
function pageSource(href: string): string {
	const { pathname, search } = new URL(href);
	// Why the endpoint before the list arrives, with no wait: it renders a static page too, so it is
	// never wrong, and a wait would add a round trip to the click.
	return search === "" && statics?.has(pathname) === true
		? pathname
		: `/_ebi/rsc?path=${encodeURIComponent(pathname + search)}&document`;
}

/** A page from the server: its document, its URL, and its CSP header. */
type Page = { document: Document; url: string; csp: string | null };

// oxlint-disable-next-line typescript/promise-function-async -- the handoff keeps this exact promise.
function fetchPage(href: string, signal?: AbortSignal): Promise<Page | null> {
	// Why any other status: a 404 or 500 page is a page too. Why no redirect and no 401 or 403: auth
	// answers so, and a prefetch must not follow it to a login page or keep it. A document load
	// follows it, as the router does. Why `Purpose`: a server can tell a prefetch from a visit, and
	// ngrok's auth answers a prefetch with a 401. A script cannot send `Sec-Purpose`.
	const headers: Record<string, string> = { accept: "text/html" };
	if (signal != null) {
		headers.purpose = "prefetch";
	}
	return fetch(pageSource(href), { headers, redirect: "manual", signal: signal ?? null }).then(
		async (response) =>
			response.type !== "opaqueredirect" &&
			response.status !== 401 &&
			response.status !== 403 &&
			response.headers.get("content-type")?.startsWith("text/html") === true
				? {
						document: new DOMParser().parseFromString(await response.text(), "text/html"),
						url: href,
						csp: response.headers.get("content-security-policy"),
					}
				: null,
		() => null,
	);
}

/** Starts a prefetch of `href` that the page on screen owns. The oldest prefetch goes when the set is full. */
function prefetch(href: string): void {
	if (ahead.has(href)) {
		return;
	}
	for (const [old, { abort }] of ahead) {
		if (ahead.size < AHEAD_MAX) {
			break;
		}
		abort.abort();
		ahead.delete(old);
	}
	const abort = new AbortController();
	ahead.set(href, { page: fetchPage(href, abort.signal), abort });
}

/** Takes the prefetch of `href`, if any, and aborts and drops each other one. */
function takeAhead(href: string): Promise<Page | null> | undefined {
	const kept = ahead.get(href);
	for (const [other, { abort }] of ahead) {
		if (other !== href) {
			abort.abort();
		}
	}
	ahead.clear();
	return kept?.page;
}

/** Whether the visitor or the network asks for fewer bytes: Save-Data, 2G, or `prefers-reduced-data`. */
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

/**
 * Prefetches the static pages that the viewport links to, in page order, two at a time, until the set
 * is full or the page load has read `IDLE_BYTES`. Why only static pages: the host serves each as a
 * file, so idle prefetch runs no loader and calls no API. Why the viewport now: a link that left
 * the viewport before idle is a link that the visitor scrolled past.
 */
function prefetchVisible(): void {
	if (booted || document.hidden || savesData() || statics == null) {
		return;
	}
	const hrefs = new Set<string>();
	for (const anchor of document.querySelectorAll<HTMLAnchorElement>("a[href]")) {
		const box = anchor.getBoundingClientRect();
		const { pathname, search } = new URL(anchor.href);
		if (
			box.bottom > 0 &&
			box.top < innerHeight &&
			box.width > 0 &&
			search === "" &&
			statics.has(pathname) &&
			pathname !== location.pathname &&
			navigable(anchor)
		) {
			hrefs.add(anchor.href);
		}
	}
	const queue = [...hrefs].filter((href) => !ahead.has(href)).slice(0, AHEAD_MAX - ahead.size);
	const next = async (): Promise<void> => {
		const href = queue.shift();
		if (href == null || document.hidden || idleBytes >= IDLE_BYTES) {
			return;
		}
		prefetch(href);
		const page = await ahead.get(href)?.page;
		idleBytes += page?.document.documentElement.outerHTML.length ?? 0;
		await next();
	};
	void next();
	void next();
}

/**
 * Runs `prefetchVisible` when the browser is idle, once for each document load. Why not after a swap:
 * the byte budget is for one page load, and hover and press still prefetch on a swapped page. Why the
 * fallback: Safari has no `requestIdleCallback`.
 */
function prefetchWhenIdle(): void {
	if (typeof requestIdleCallback === "function") {
		requestIdleCallback(prefetchVisible);
	} else {
		setTimeout(prefetchVisible, 200);
	}
}

/**
 * The nonce of this document's CSP, or `""` for a page with no nonce. Why this document's: a script
 * from another response carries that response's nonce, which this document's CSP blocks. Why read
 * the property: the browser hides the `nonce` attribute after the parse.
 */
function liveNonce(): string {
	return document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";
}

/**
 * The text of each inline script of the first document. Why: the live CSP is that document's, so a
 * page with no nonce allows only the scripts whose hashes it lists, which are the scripts it ran.
 */
const firstScripts = new Set(
	[...document.querySelectorAll("script:not([src])")].map((script) => script.textContent),
);

async function sha256(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return btoa(String.fromCodePoint(...new Uint8Array(digest)));
}

/**
 * Decides, before a swap, which scripts of the new page run. A script runs when its own server
 * trusted it (a nonce, a hash in its CSP, or no CSP) and the live CSP allows it. `null` when a
 * needed script cannot run: a head script, which sets state such as the theme, or any script of a
 * page that boots React. Then the page loads as a document, so it is never wrong.
 */
async function scriptPlan(page: Page): Promise<HTMLScriptElement[] | null> {
	const nonce = liveNonce();
	const needsBody = Number(
		page.document.querySelector<HTMLMetaElement>('meta[name="ebi-boot"]')?.content ?? 0,
	);
	const run: HTMLScriptElement[] = [];
	for (const script of page.document.querySelectorAll("script")) {
		const text = script.textContent;
		// oxlint-disable-next-line no-await-in-loop -- a page has few scripts, and the order is the page's.
		const trusted =
			page.csp == null ||
			script.hasAttribute("nonce") ||
			(script.src === "" && page.csp.includes(`'sha256-${await sha256(text)}'`));
		// Why skip an untrusted script: its own CSP blocks it on a document load too.
		if (trusted && (page.csp == null || nonce !== "" || firstScripts.has(text))) {
			run.push(script);
		} else if (trusted && (page.document.head.contains(script) || needsBody > 0)) {
			return null;
		}
	}
	return run;
}

/** A copy of a script that runs when it goes in, in order, as a document load runs it. */
function freshScript(old: HTMLScriptElement, nonce: string): HTMLScriptElement {
	const script = document.createElement("script");
	for (const name of old.getAttributeNames()) {
		if (name !== "nonce") {
			script.setAttribute(name, old.getAttribute(name) ?? "");
		}
	}
	// Why the live nonce: the new page's nonce belongs to another response, which this CSP blocks.
	if (nonce !== "") {
		script.nonce = nonce;
	}
	script.textContent = old.textContent;
	return script;
}

/**
 * Puts a page's attributes on the live `<html>`, such as a theme class, `data-*`, `lang`, and `dir`.
 * Why: the server renders a cookie or forced theme there, and a swap keeps the live element.
 */
function setRoot(attributes: RootAttributes): void {
	const root = document.documentElement;
	const names = new Set(attributes.map(([name]) => name));
	for (const name of root.getAttributeNames()) {
		if (!names.has(name)) {
			root.removeAttribute(name);
		}
	}
	for (const [name, value] of attributes) {
		root.setAttribute(name, value);
	}
}

/**
 * The pages that history entries left, by entry. Back and forward put the same nodes back, with their
 * form state, and make no request. Why not a cache: each page has one owner, its history entry, and
 * the browser drops entries the same way. The size cap bounds a long session.
 */
const left = new Map<
	number,
	{ head: Node[]; body: Node[]; offset: number; root: RootAttributes }
>();
const LEFT_MAX = 20;
let entry = 0;

function entryOf(state: unknown): number | undefined {
	const key: unknown =
		typeof state === "object" && state != null ? Reflect.get(state, "ebi") : null;
	return typeof key === "number" ? key : undefined;
}

/** Takes the current page out of the document, and keeps it for its history entry. */
function leave(): void {
	left.set(entry, {
		head: [...document.head.childNodes],
		body: [...document.body.childNodes],
		offset: scrollY,
		root: rootAttributes(document.documentElement),
	});
	for (const key of left.keys()) {
		if (left.size <= LEFT_MAX) {
			break;
		}
		left.delete(key);
	}
}

/** The attributes of `<html>`, as name and value. */
type RootAttributes = [string, string][];

function rootAttributes(root: Element): RootAttributes {
	return root.getAttributeNames().map((name) => [name, root.getAttribute(name) ?? ""]);
}

/** Shows a page: its head and body nodes, then its scroll position or its hash target. */
function show({
	scripts,
	nonce,
	head,
	body,
	url,
	offset,
}: {
	scripts: HTMLScriptElement[];
	nonce: string;
	head: Node[];
	body: Node[];
	url: string;
	offset: number;
}): void {
	// Why reuse a stylesheet node: a new node would load the sheet again and repaint.
	const sheets = new Map<string, Element>();
	for (const link of document.head.querySelectorAll('link[rel="stylesheet"]')) {
		sheets.set(link.getAttribute("href") ?? "", link);
	}
	document.head.replaceChildren(
		...head.map((node) =>
			node instanceof Element && node.matches('link[rel="stylesheet"]')
				? (sheets.get(node.getAttribute("href") ?? "") ?? node)
				: node,
		),
	);
	// Why the children: listeners and observers on the body element stay, as in a React commit.
	document.body.replaceChildren(...body);
	// Why copies, and only now: a script that went into another document is marked as started and
	// never runs again. A copy put in this document runs at once, in page order, before a paint.
	for (const script of scripts) {
		script.replaceWith(freshScript(script, nonce));
	}
	shown = pageOf(url);
	const { hash } = new URL(url);
	const anchor =
		hash === ""
			? null
			: document.querySelector(`[id="${CSS.escape(decodeURIComponent(hash.slice(1)))}"]`);
	if (anchor == null) {
		scrollTo(0, offset);
	} else {
		anchor.scrollIntoView();
	}
	start();
}

/**
 * Marks the link of a navigation in flight with `data-pending` and `aria-busy="true"`, and returns
 * the function that clears them. Why the names: a framework-neutral contract that mantle styles in
 * one base rule. Why keep an `aria-busy` that the app set: it is the app's state.
 */
function markPending(anchor: HTMLAnchorElement): () => void {
	const busy = !anchor.hasAttribute("aria-busy");
	anchor.dataset.pending = "";
	if (busy) {
		anchor.setAttribute("aria-busy", "true");
	}
	return () => {
		delete anchor.dataset.pending;
		if (busy) {
			anchor.removeAttribute("aria-busy");
		}
	};
}

async function go(href: string, anchor?: HTMLAnchorElement): Promise<void> {
	const pending = takeAhead(href) ?? fetchPage(href);
	const clear = anchor == null ? undefined : markPending(anchor);
	navigating = true;
	const page = await pending;
	navigating = false;
	const scripts = page == null ? null : await scriptPlan(page);
	if (page == null || scripts == null || booting != null) {
		// Why on `pageshow`: the link stays marked while the document loads. Back from it can show
		// this page from the back/forward cache, where the link must be at rest.
		if (clear != null) {
			addEventListener("pageshow", clear, { once: true });
		}
		location.assign(href);
		return;
	}
	// Why before `leave`: the history entry keeps the page's nodes, and back must show the link at rest.
	clear?.();
	leave();
	entry = Date.now();
	history.pushState({ ebi: entry }, "", page.url);
	// Why: the new page's Flight scripts push to this list, which the boot reads. The old page's
	// chunks must not reach it.
	Reflect.set(globalThis, "__FLIGHT_DATA", []);
	for (const { name, value } of page.document.body.attributes) {
		document.body.setAttribute(name, value);
	}
	setRoot(rootAttributes(page.document.documentElement));
	show({
		// Why the head too: an inline head script, such as mantle's theme script, sets state on
		// `<html>` that the new page needs. Each script must set or clear its state on each run.
		scripts,
		nonce: liveNonce(),
		head: [...page.document.head.childNodes],
		body: [...page.document.body.childNodes],
		url: page.url,
		offset: 0,
	});
}

/** Back or forward: the entry's own page, else the server's. */
async function pop(): Promise<void> {
	const target = entryOf(history.state);
	// Why: a fragment link, and back and forward over it, stay on the same page, and the browser
	// scrolls. The browser fires `popstate` for the link's new entry too, with no state, so that
	// entry takes the page's.
	if (target === entry || (target == null && pageOf(location.href) === shown)) {
		history.replaceState({ ...history.state, ebi: entry }, "");
		return;
	}
	const kept = target == null ? undefined : left.get(target);
	if (kept == null || target == null) {
		// An entry from before this runtime, or one past the cap: a document load restores it.
		location.reload();
		return;
	}
	leave();
	left.delete(target);
	entry = target;
	setRoot(kept.root);
	// Why again: the page's head scripts set state on `<html>`, such as the forced theme, that the
	// page left behind changed. They ran in this document before, so the live CSP allows them.
	const scripts = kept.head.filter(
		(node): node is HTMLScriptElement => node instanceof HTMLScriptElement && node.src === "",
	);
	show({ ...kept, scripts, nonce: liveNonce(), url: location.href });
}

let intent: ReturnType<typeof setTimeout> | undefined;
function arm(event: Event): void {
	const anchor = booted ? null : linkOf(event);
	if (anchor != null) {
		loadStatics();
	}
	if (anchor == null || ahead.has(anchor.href)) {
		return;
	}
	clearTimeout(intent);
	const { href } = anchor;
	// Why no wait on touch and keyboard focus: no pointer rests, and the click follows at once.
	intent = setTimeout(
		() => {
			prefetch(href);
		},
		event.type === "mouseover" ? INTENT_MS : 0,
	);
}

/**
 * A press of a mouse or pen on a link starts its fetch, about 100 ms before the click. Why not touch:
 * a touch press starts each scroll, and `touchstart` already arms. The click commits, as before; a
 * press that ends in no click (a drag, a cancel) aborts the fetch.
 */
let pressed: string | undefined;
addEventListener(
	"pointerdown",
	(event) => {
		const anchor = booted || event.pointerType === "touch" ? null : linkOf(event);
		if (
			anchor == null ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey ||
			ahead.has(anchor.href)
		) {
			return;
		}
		clearTimeout(intent);
		prefetch(anchor.href);
		pressed = anchor.href;
	},
	{ passive: true },
);
function unpress(): void {
	const href = pressed;
	pressed = undefined;
	if (href != null) {
		ahead.get(href)?.abort.abort();
		ahead.delete(href);
	}
}
addEventListener("pointercancel", unpress);
addEventListener("dragstart", unpress);
addEventListener("pointerup", () => {
	// Why a timer: the click comes after `pointerup` in the same input, and takes the fetch first.
	setTimeout(unpress, 0);
});

// Why after load too: a click with no hover or focus first, such as from a screen reader, then finds
// the list. Why not at idle: a slow CPU can reach idle only as the first click starts. Why the state
// check: the runtime can run after the load event.
if (document.readyState === "complete") {
	setTimeout(loadStatics, 0);
} else {
	addEventListener("load", () => {
		setTimeout(loadStatics, 0);
	});
}
addEventListener("mouseover", arm, { passive: true });
addEventListener("touchstart", arm, { passive: true });
addEventListener("focusin", arm);
addEventListener("mouseout", () => {
	clearTimeout(intent);
});
addEventListener("click", (event) => {
	const anchor = booted ? null : linkOf(event);
	if (
		anchor == null ||
		event.defaultPrevented ||
		event.button !== 0 ||
		event.metaKey ||
		event.ctrlKey ||
		event.shiftKey ||
		event.altKey
	) {
		return;
	}
	event.preventDefault();
	clearTimeout(intent);
	pressed = undefined;
	void go(anchor.href, anchor);
});
addEventListener("popstate", () => {
	if (!booted) {
		void pop();
	}
});
addEventListener("focus", onWake);
addEventListener("online", onWake);
document.addEventListener("visibilitychange", onWake);
history.scrollRestoration = "manual";
history.replaceState({ ...history.state, ebi: entry }, "");

// Why at once when the head says so: the page hydrates while it streams, as with no runtime.
if (document.readyState === "loading" && bootMode() < 3) {
	document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
	start();
}
