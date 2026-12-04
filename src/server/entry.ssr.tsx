// The ssr environment entry: Flight to HTML, the PPR prelude at build time, and resume per request.
import { createFromReadableStream, getClientEntryUrl } from "@vitejs/plugin-rsc/ssr";
import { Suspense, use } from "react";
import type { ReactNode } from "react";
import { renderToReadableStream, resume } from "react-dom/server.edge";
import type { PostponedState } from "react-dom/static";
import { prerender } from "react-dom/static.edge";

import { CLIENT_RENDER_DIGEST, ClientRoute, Router, SEGMENT_FRAME } from "../client/router.js";
import { errors, setErrorCatalog } from "../core/errors.js";
import { decodeErrorDigest, SERVER_ERROR_DIGEST } from "../core/route-error.js";
import type { Payload, Segment } from "../core/routes.js";
import { injectFlight } from "./inject-flight.js";

// Why: the router renders here too, and a server error message carries the cause and the fix.
setErrorCatalog(errors);

function bootstrapScriptContent(): string {
	return `import(${JSON.stringify(getClientEntryUrl())})`;
}

function root(flight: ReadableStream<Uint8Array> | Promise<Payload>): ReactNode {
	let payload: Promise<Payload> | undefined;
	function SsrRoot(): ReactNode {
		payload ??= flight instanceof Promise ? flight : createFromReadableStream<Payload>(flight);
		return <Router initial={use(payload)} />;
	}
	return <SsrRoot />;
}

/** Gives the client-render handoff its digest, and reports each other error. */
function onError(error: unknown): string | undefined {
	const digest =
		typeof error === "object" &&
		error != null &&
		"digest" in error &&
		typeof error.digest === "string"
			? error.digest
			: undefined;
	// The handoff, and a route error response such as `notFound()`: the browser reads the digest. A
	// server error that the Flight render logged keeps its id.
	if (
		digest != null &&
		(digest === CLIENT_RENDER_DIGEST ||
			digest.startsWith(SERVER_ERROR_DIGEST) ||
			decodeErrorDigest(digest) != null)
	) {
		return digest;
	}
	// oxlint-disable-next-line no-console -- the server has no other error sink yet; React swallows the error otherwise.
	console.error(error);
	return undefined;
}

function bytesStream(bytes: Uint8Array<ArrayBuffer>): ReadableStream<Uint8Array> {
	return new Blob([bytes]).stream();
}

/** Keeps a Flight stream open, so React DOM sees the holes as pending, not as errors. */
function holdOpen(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
	return stream.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			flush: async () =>
				new Promise<void>(() => {
					// Never settles: the holes stay open until the prerender aborts.
				}),
		}),
	);
}

/**
 * The depth of the deepest segment in a component stack, or `undefined` when it has none. Then the
 * caller puts the error on the page segment.
 */
function segmentDepth(componentStack: string | null | undefined): number | undefined {
	const count =
		componentStack?.split("\n").filter((line) => line.includes(SEGMENT_FRAME)).length ?? 0;
	return count === 0 ? undefined : count - 1;
}

/**
 * Renders the HTML of a Flight payload. `onRenderError` gets each error that a component threw, other
 * than the planned client-render handoff, with the depth of the segment that threw it.
 */
export async function renderHtml(
	flight: ReadableStream<Uint8Array>,
	{
		allReady = false,
		nonce,
		onRenderError,
	}: {
		allReady?: boolean;
		nonce?: string | undefined;
		onRenderError?: (error: unknown, depth: number | undefined) => void;
	} = {},
): Promise<ReadableStream<Uint8Array>> {
	const [forHtml, forBrowser] = flight.tee();
	const html = await renderToReadableStream(root(forHtml), {
		bootstrapScriptContent: bootstrapScriptContent(),
		nonce,
		// A no-JS form POST waits for the whole page, so no content sits in hidden segments.
		...(allReady && { progressiveChunkSize: Number.MAX_SAFE_INTEGER }),
		onError(error, info) {
			const digest = onError(error);
			if (digest !== CLIENT_RENDER_DIGEST) {
				onRenderError?.(error, segmentDepth(info.componentStack));
			}
			return digest;
		},
	});
	if (allReady) {
		await html.allReady;
	}
	return html.pipeThrough(injectFlight(forBrowser, { nonce }));
}

/** An inline script with no attribute, or only an `id`, and its text. */
const INLINE_SCRIPT = /<script(?<attributes>(?: id="[^"]*")?)>(?<text>[^<]*)<\/script>/gu;

/** Why: React's `prerender` takes no nonce, so the build finds React's scripts by their text. */
const PRERENDER_OPTIONS = {
	bootstrapScriptContent: bootstrapScriptContent(),
	// Why: a completed boundary goes into the shell inline, so the shell needs no reveal script.
	progressiveChunkSize: Number.MAX_SAFE_INTEGER,
};

let frameworkScripts: Promise<Set<string>> | undefined;

/**
 * The text of each script that React and ebi write into a prelude, from a prelude with no page
 * content: the bootstrap script, React's timer for a hole, and its replay of a form submitted
 * before hydration. Why a prelude and not a list: the scripts change with the version of React.
 */
async function prerenderedScripts(): Promise<Set<string>> {
	frameworkScripts ??= (async () => {
		const controller = new AbortController();
		function Hole(): ReactNode {
			return use(new Promise<never>(() => {}));
		}
		const pending = prerender(
			<html>
				<body>
					<Suspense>
						<Hole />
					</Suspense>
					<form action={async () => {}} />
				</body>
			</html>,
			{ ...PRERENDER_OPTIONS, signal: controller.signal, onError: () => undefined },
		);
		setTimeout(() => {
			controller.abort(new Error("ebi: probe cutoff"));
		}, 0);
		const text = await new Response((await pending).prelude).text();
		return new Set([...text.matchAll(INLINE_SCRIPT)].map((match) => match.groups?.text ?? ""));
	})();
	return frameworkScripts;
}

/**
 * A script with no nonce that defines a function of React's runtime, such as `$RC` that reveals a
 * boundary. Why any text: the runtime holds `<`, so `INLINE_SCRIPT` does not match it.
 */
const REACT_RUNTIME = /<script(?: id="[^"]*")?>(?:(?!<\/script>)[\s\S])*?\$R[A-Z]\s*=/u;

/**
 * Gives the placeholder to the scripts of a prelude that ebi or React wrote. Why not each script:
 * raw HTML of the page can hold a script, and a nonce would trust it. A script that the app trusts
 * carries `nonce()`, so it has the placeholder already. `null` when React wrote another runtime
 * script, such as `$RC` for an image in a `ViewTransition`: the CSP would block it, and the resumed
 * holes call it, so the page renders on each request instead.
 */
async function trustFrameworkScripts(prelude: string, placeholder: string): Promise<string | null> {
	const trusted = await prerenderedScripts();
	const out = prelude.replaceAll(INLINE_SCRIPT, (tag, attributes: string, text: string) =>
		trusted.has(text) ? `<script nonce="${placeholder}"${attributes}>${text}</script>` : tag,
	);
	return REACT_RUNTIME.test(out) ? null : out;
}

/** How long the HTML prerender waits for a partial page before it cuts off the open holes. */
const HTML_CUTOFF_MS = 300;

/**
 * The script that React puts after a shell with open boundaries. It records when the shell painted,
 * and React then holds each boundary until 300 ms after that paint.
 *
 * Why remove it from a PPR prelude: the prelude paints at once, and its holes are often the page's
 * largest content, so the hold adds up to 300 ms to LCP. With no mark, React reveals the first holes
 * on the next frame. React's reveal sets the mark again, so later holes still batch every 300 ms.
 */
const SHELL_PAINT_MARK =
	/<script\b[^>]*>requestAnimationFrame\(function\(\)\{\$RT=performance\.now\(\)\}\);<\/script>/gu;

/**
 * Removes React's paint mark from a PPR prelude. Why the last match: React writes the mark after the
 * shell, so an earlier match is the app's own markup, such as an inert script in a `<template>`.
 */
function withoutPaintMark(prelude: string): string {
	const mark = [...prelude.matchAll(SHELL_PAINT_MARK)].at(-1);
	return mark == null
		? prelude
		: prelude.slice(0, mark.index) + prelude.slice(mark.index + mark[0].length);
}

/**
 * Build time. A partial Flight prelude gives an HTML prelude plus `postponed`; a full one gives a
 * static page. `null` when the page has holes but no shell that a CSP allows (see `trustFrameworkScripts`).
 */
export async function prerenderHtml({
	flight,
	partial,
	placeholder,
}: {
	flight: Uint8Array<ArrayBuffer>;
	partial: boolean;
	/** What `nonce()` returned in the prerender. */
	placeholder: string;
}): Promise<{ prelude: string; postponed: PostponedState | null } | null> {
	const controller = new AbortController();
	const pending = prerender(root(partial ? holdOpen(bytesStream(flight)) : bytesStream(flight)), {
		...PRERENDER_OPTIONS,
		signal: controller.signal,
		onError(error) {
			if (!controller.signal.aborted) {
				onError(error);
			}
		},
	});
	if (partial) {
		setTimeout(() => {
			controller.abort(new Error("ebi: html cutoff"));
		}, HTML_CUTOFF_MS);
	}
	const result = await pending;
	if (result.postponed != null) {
		// Why: each request swaps in its own nonce (`withNonce`).
		const prelude = await trustFrameworkScripts(
			withoutPaintMark(await new Response(result.prelude).text()),
			placeholder,
		);
		return prelude == null ? null : { prelude, postponed: result.postponed };
	}
	// A static page carries its own Flight data for hydration.
	const withData = result.prelude.pipeThrough(injectFlight(bytesStream(flight)));
	// Why drop the placeholder: app-server trusts the inline scripts of a static page by their hashes.
	return {
		prelude: withNonce(await new Response(withData).text(), { placeholder, nonce: undefined }),
		postponed: null,
	};
}

/** What a request sends to `resumeHtml` in place of Flight to decode. See `reusesShell` in the rsc entry. */
export type Reuse = {
	/** The base64 Flight bytes of the document at build time. */
	flight: string;
	leaf: Payload["leaf"];
	/** The key of the leaf segment on this request. */
	key: string;
	url: string;
	queries: Payload["queries"];
};

/**
 * The layout segments of each reused document, decoded once. Why a map of strings: each key is a
 * string of the PPR manifest, so it holds nothing new, and it has one entry for each PPR route.
 */
const layoutSegments = new Map<string, Promise<Segment[]>>();

/**
 * The layouts of a build-time document payload. Why held open: the payload's queries never resolve.
 * Why the async function: the decoded payload is a Flight thenable, and its `then` returns nothing.
 */
async function decodeLayouts(flight: string): Promise<Segment[]> {
	const payload = await createFromReadableStream<Payload>(
		holdOpen(bytesStream(Uint8Array.from(Buffer.from(flight, "base64")))),
	);
	return payload.segments.slice(0, -1);
}

async function layoutsOf(flight: string): Promise<Segment[]> {
	let segments = layoutSegments.get(flight);
	if (segments == null) {
		segments = decodeLayouts(flight);
		layoutSegments.set(flight, segments);
	}
	return segments;
}

/**
 * The payload that ssr renders from the build's layouts, this request's client page, and its queries.
 * Why the page here: a client route's segment is only `ClientRoute`, which ssr renders as the browser does.
 */
async function reusedPayload({ flight, leaf, key, url, queries }: Reuse): Promise<Payload> {
	const page: Segment = {
		id: leaf.id,
		key,
		element: <ClientRoute id={leaf.id} params={leaf.params} />,
	};
	return {
		segments: [...(await layoutsOf(flight)), page],
		leaf,
		url,
		...(queries != null && { queries }),
	};
}

/**
 * Resumes the holes of a PPR shell. With `reuse`, ssr renders from the build's layouts and decodes no
 * Flight, and `flight` goes only to the browser.
 */
export async function resumeHtml(
	flight: ReadableStream<Uint8Array>,
	{
		postponed,
		nonce,
		reuse,
	}: { postponed: PostponedState; nonce?: string | undefined; reuse?: Reuse },
): Promise<ReadableStream<Uint8Array>> {
	if (reuse != null) {
		const resumed = await resume(root(reusedPayload(reuse)), postponed, { nonce, onError });
		return resumed.pipeThrough(injectFlight(flight, { nonce }));
	}
	const [forHtml, forBrowser] = flight.tee();
	const resumed = await resume(root(forHtml), postponed, { nonce, onError });
	return resumed.pipeThrough(injectFlight(forBrowser, { nonce }));
}

/** Puts the request's nonce in place of the placeholder in a prelude. With no nonce, it removes the attribute. */
function withNonce(
	prelude: string,
	{ placeholder, nonce }: { placeholder: string; nonce: string | undefined },
): string {
	return prelude.replaceAll(` nonce="${placeholder}"`, nonce == null ? "" : ` nonce="${nonce}"`);
}

/** The prelude goes out at once; the resumed holes follow on the same response. */
export function stitch(
	{ prelude, placeholder }: { prelude: string; placeholder: string },
	rest: Promise<ReadableStream<Uint8Array>>,
	{ nonce }: { nonce?: string | undefined } = {},
): ReadableStream<Uint8Array> {
	const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
	const writer = writable.getWriter();
	void (async () => {
		await writer.write(new TextEncoder().encode(withNonce(prelude, { placeholder, nonce })));
		writer.releaseLock();
		await (await rest).pipeTo(writable);
	})().catch(async (error: unknown) => writable.abort(error));
	return readable;
}
