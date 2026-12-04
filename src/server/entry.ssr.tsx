// The ssr environment entry: Flight to HTML, the PPR prelude at build time, and resume per request.
import { createFromReadableStream, getClientEntryUrl } from "@vitejs/plugin-rsc/ssr";
import { Suspense, use } from "react";
import type { ReactNode } from "react";
import { renderToReadableStream, resume } from "react-dom/server.edge";
import type { PostponedState } from "react-dom/static";
import { prerender } from "react-dom/static.edge";

import { CLIENT_RENDER_DIGEST, Router, SEGMENT_FRAME } from "../client/router.js";
import { errors, setErrorCatalog } from "../core/errors.js";
import { decodeErrorDigest, SERVER_ERROR_DIGEST } from "../core/route-error.js";
import { BUILT_DOCUMENT } from "../core/routes.js";
import type { Payload } from "../core/routes.js";
import { escapeScript, withFlight } from "./inject-flight.js";

// Why: the router renders here too, and a server error message carries the cause and the fix.
setErrorCatalog(errors);

function bootstrapScriptContent(): string {
	return `import(${JSON.stringify(getClientEntryUrl())})`;
}

/**
 * The router on a document's payload. Why `read` runs in the render: the Flight client gives the
 * assets of each client module that it decodes to the render that is current, as preloads.
 */
function root(read: () => PromiseLike<Payload>): ReactNode {
	let payload: PromiseLike<Payload> | undefined;
	function SsrRoot(): ReactNode {
		payload ??= read();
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

/** A stream of one chunk. Why not `Blob.stream()`: it reads the bytes in a later task. */
function bytesStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(bytes);
			controller.close();
		},
	});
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
	const html = await renderToReadableStream(
		root(async () => createFromReadableStream<Payload>(forHtml)),
		{
			bootstrapScriptContent: bootstrapScriptContent(),
			nonce,
			// A no-JS form POST and a crawler wait for the whole page, so no content sits in hidden segments.
			...(allReady && { progressiveChunkSize: Number.MAX_SAFE_INTEGER }),
			onError(error, info) {
				const digest = onError(error);
				if (digest !== CLIENT_RENDER_DIGEST) {
					onRenderError?.(error, segmentDepth(info.componentStack));
				}
				return digest;
			},
		},
	);
	if (allReady) {
		await html.allReady;
	}
	return withFlight({ html, flight: forBrowser, nonce });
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

/** The queries of a page in a prerender: a hole that each request fills. */
const QUERIES_HOLE = new Promise<never>(() => {
	// Never settles: the hole stays open until the prerender aborts.
});

/**
 * Build time. A page with a hole gives an HTML prelude plus `postponed`; a page with none gives a
 * static page. `null` when the page has holes but no shell that a CSP allows (see `trustFrameworkScripts`).
 *
 * Why the queries' hole is made here and not in the Flight data: a Flight render with no `dynamic()`
 * then ends by itself, so the build knows that the data is whole.
 */
export async function prerenderHtml({
	flight,
	partial,
	queries,
	placeholder,
}: {
	flight: Uint8Array<ArrayBuffer>;
	/** The Flight render reached `dynamic()`, so its data has open holes. */
	partial: boolean;
	/** The page declares queries. */
	queries: boolean;
	/** What `nonce()` returned in the prerender. */
	placeholder: string;
}): Promise<{ prelude: string; postponed: PostponedState | null } | null> {
	const controller = new AbortController();
	const read = async (): Promise<Payload> => {
		const stream = bytesStream(flight);
		const payload = await createFromReadableStream<Payload>(partial ? holdOpen(stream) : stream);
		return queries ? { ...payload, queries: QUERIES_HOLE } : payload;
	};
	const pending = prerender(root(read), {
		...PRERENDER_OPTIONS,
		signal: controller.signal,
		onError(error) {
			if (!controller.signal.aborted) {
				onError(error);
			}
		},
	});
	if (partial || queries) {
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
	const withData = withFlight({ html: result.prelude, flight: bytesStream(flight) });
	// Why drop the placeholder: app-server trusts the inline scripts of a static page by their hashes.
	return {
		prelude: withNonce(await new Response(withData).text(), { placeholder, nonce: undefined }),
		postponed: null,
	};
}

const encoder = new TextEncoder();

/** Puts the request's nonce in place of the placeholder in a prelude. With no nonce, it removes the attribute. */
function withNonce(
	prelude: string,
	{ placeholder, nonce }: { placeholder: string; nonce: string | undefined },
): string {
	return prelude.replaceAll(` nonce="${placeholder}"`, nonce == null ? "" : ` nonce="${nonce}"`);
}

/**
 * The document of a PPR shell: the prelude goes out at once, and the resumed holes follow on the
 * same response, with the Flight data.
 *
 * `built` is the Flight text of the build's document, when the request takes its layouts from it.
 * `flight` then holds only the page's segment, and the browser gets the text in a script. Why a
 * decode of the text for each request: a decoded value can hold state, such as an iterator that one
 * render uses up. Why the page's segment comes through Flight too: the render then reads what the
 * browser reads, and Flight changes some values, such as a `URLSearchParams`.
 */
export function resumeHtml({
	shell,
	postponed,
	nonce,
	flight,
	built,
}: {
	shell: { prelude: string; placeholder: string };
	postponed: PostponedState;
	nonce?: string | undefined;
	flight: ReadableStream<Uint8Array>;
	built?: string | undefined;
}): ReadableStream<Uint8Array> {
	const head = encoder.encode(withNonce(shell.prelude, { placeholder: shell.placeholder, nonce }));
	const [forHtml, forBrowser] = flight.tee();
	const read = async (): Promise<Payload> => {
		if (built == null) {
			return createFromReadableStream<Payload>(forHtml);
		}
		const [document, page] = await Promise.all([
			createFromReadableStream<Payload>(bytesStream(encoder.encode(built))),
			createFromReadableStream<Payload>(forHtml),
		]);
		return { ...page, segments: [...document.segments.slice(0, -1), ...page.segments] };
	};
	const scripts =
		built == null
			? []
			: [
					encoder.encode(
						`<script${nonce == null ? "" : ` nonce="${nonce}"`}>self.${BUILT_DOCUMENT}=${escapeScript(JSON.stringify(built))}</script>`,
					),
				];
	// Why no wait for the render: the prelude then leaves before the layouts decode, and a decode
	// can wait for a client module to load.
	const html = resume(root(read), postponed, { nonce, onError });
	return withFlight({ head, html, flight: forBrowser, scripts, nonce });
}
