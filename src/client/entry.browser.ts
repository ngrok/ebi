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
/** The one prefetched page. A new intent replaces it, and the click that reads it takes it. */
let handoff: { href: string; page: Promise<Page | null> } | undefined;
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

/** Boots React on the events that make TanStack Query refetch: focus, a visible tab, and reconnect. */
function onWake(): void {
	if (!navigating && bootMode() === 1 && document.visibilityState === "visible") {
		boot();
	}
}

function start(): void {
	const mode = bootMode();
	if (mode === 2) {
		boot();
	}
}

function linkOf(event: Event): HTMLAnchorElement | null {
	const anchor = event.target instanceof Element ? event.target.closest("a") : null;
	if (
		anchor == null ||
		anchor.href === "" ||
		anchor.target !== "" ||
		anchor.hasAttribute("download") ||
		anchor.dataset.reload != null ||
		new URL(anchor.href).origin !== location.origin
	) {
		return null;
	}
	return anchor;
}

/** A page from the server: its document, and its URL after redirects. */
type Page = { document: Document; url: string };

// oxlint-disable-next-line typescript/promise-function-async -- the handoff keeps this exact promise.
function fetchPage(href: string): Promise<Page | null> {
	// Why the header: the server renders the whole page with no hidden segments, so the swap needs no
	// reveal scripts and shows each part at once. Why any status: a 404 or 500 page is a page too.
	return fetch(href, { headers: { "x-ebi": "document" } }).then(
		async (response) =>
			response.headers.get("content-type")?.startsWith("text/html") === true
				? {
						document: new DOMParser().parseFromString(await response.text(), "text/html"),
						url: response.url + new URL(href).hash,
					}
				: null,
		() => null,
	);
}

/** Makes each script of the new body run when it goes in, in order, as a document load runs them. */
function runScripts(root: Element): void {
	for (const old of root.querySelectorAll("script")) {
		const script = document.createElement("script");
		for (const { name, value } of old.attributes) {
			script.setAttribute(name, value);
		}
		script.textContent = old.textContent;
		old.replaceWith(script);
	}
}

/**
 * The pages that history entries left, by entry. Back and forward put the same nodes back, with their
 * form state, and make no request. Why not a cache: each page has one owner, its history entry, and
 * the browser drops entries the same way. The size cap bounds a long session.
 */
const left = new Map<number, { head: Node[]; body: Node[]; offset: number }>();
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
	});
	for (const key of left.keys()) {
		if (left.size <= LEFT_MAX) {
			break;
		}
		left.delete(key);
	}
}

/** Shows a page: its head and body nodes, then its scroll position or its hash target. */
function show({
	head,
	body,
	url,
	offset,
}: {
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

async function go(href: string): Promise<void> {
	const pending = handoff?.href === href ? handoff.page : fetchPage(href);
	handoff = undefined;
	navigating = true;
	const page = await pending;
	navigating = false;
	if (page == null || booting != null) {
		location.assign(href);
		return;
	}
	leave();
	entry = Date.now();
	history.pushState({ ebi: entry }, "", page.url);
	// Why: the new page's Flight scripts push to this list, which the boot reads. The old page's
	// chunks must not reach it.
	Reflect.set(globalThis, "__FLIGHT_DATA", []);
	for (const { name, value } of page.document.body.attributes) {
		document.body.setAttribute(name, value);
	}
	runScripts(page.document.body);
	show({
		head: [...page.document.head.childNodes],
		body: [...page.document.body.childNodes],
		url: page.url,
		offset: 0,
	});
}

/** Back or forward: the entry's own page, else the server's. */
async function pop(): Promise<void> {
	const target = entryOf(history.state);
	const kept = target == null ? undefined : left.get(target);
	if (kept == null || target == null) {
		// An entry from before this runtime, or one past the cap: a document load restores it.
		location.reload();
		return;
	}
	leave();
	left.delete(target);
	entry = target;
	show({ ...kept, url: location.href });
}

let intent: ReturnType<typeof setTimeout> | undefined;
function arm(event: Event): void {
	const anchor = booted ? null : linkOf(event);
	if (anchor == null || handoff?.href === anchor.href) {
		return;
	}
	clearTimeout(intent);
	const { href } = anchor;
	// Why no wait on touch and keyboard focus: no pointer rests, and the click follows at once.
	intent = setTimeout(
		() => {
			handoff = { href, page: fetchPage(href) };
		},
		event.type === "mouseover" ? INTENT_MS : 0,
	);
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
	const url = new URL(anchor.href);
	if (url.pathname === location.pathname && url.search === location.search && url.hash !== "") {
		return;
	}
	event.preventDefault();
	clearTimeout(intent);
	void go(anchor.href);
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
if (document.readyState === "loading" && bootMode() < 2) {
	document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
	start();
}
