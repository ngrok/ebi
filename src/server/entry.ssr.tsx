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
import { BUILT_SEGMENTS } from "../core/routes.js";
import type { Payload, Segment } from "../core/routes.js";
import { escapeScript, withFlight } from "./inject-flight.js";

// Why: the router renders here too, and a server error message carries the cause and the fix.
setErrorCatalog(errors);

function bootstrapScriptContent(): string {
	return `import(${JSON.stringify(getClientEntryUrl())})`;
}

/** The router on a document's payload: its Flight stream, or the payload itself. */
function root(source: ReadableStream<Uint8Array> | Promise<Payload>): ReactNode {
	let payload: Promise<Payload> | undefined;
	function SsrRoot(): ReactNode {
		payload ??= source instanceof Promise ? source : createFromReadableStream<Payload>(source);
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
		// A no-JS form POST and a crawler wait for the whole page, so no content sits in hidden segments.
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
	const withData = withFlight({ html: result.prelude, flight: bytesStream(flight) });
	// Why drop the placeholder: app-server trusts the inline scripts of a static page by their hashes.
	return {
		prelude: withNonce(await new Response(withData).text(), { placeholder, nonce: undefined }),
		postponed: null,
	};
}

const encoder = new TextEncoder();

/** A segment that the build rendered, as its Flight text. It holds no value of a request. */
export type BuiltSegment = { key: string; flight: string };

/** A built segment as this environment uses it: its React element, and its text in a script. */
type Decoded = { segment: Segment; text: Uint8Array };

/**
 * Each built segment that a document used, decoded one time. Why not a cache: it is output of the
 * build, read on first use. It never changes, and it has at most one entry for each segment that the
 * build stored.
 */
const decoded = new Map<string, Promise<Decoded>>();

async function decode({ flight }: BuiltSegment): Promise<Decoded> {
	// Why the `await`: the Flight client returns a thenable, and its `then` returns nothing.
	const segment = await createFromReadableStream<Segment>(bytesStream(encoder.encode(flight)));
	return { segment, text: encoder.encode(escapeScript(JSON.stringify(flight))) };
}

async function decodedSegment(built: BuiltSegment): Promise<Decoded> {
	let ready = decoded.get(built.key);
	if (ready == null) {
		ready = decode(built);
		decoded.set(built.key, ready);
	}
	return ready;
}

/** A promise that `use()` reads with no wait: React reads its `status` and `value`. */
// oxlint-disable-next-line typescript/promise-function-async -- `use()` needs the fields on the promise itself.
function fulfilled<T>(value: T): Promise<T> {
	return Object.assign(Promise.resolve(value), { status: "fulfilled" as const, value });
}

/** The parts of the script that gives the browser the built segments of a document. */
const BUILT_OPEN = encoder.encode(`self.${BUILT_SEGMENTS}=[`);
const BUILT_NEXT = encoder.encode(",");
const BUILT_CLOSE = encoder.encode("]</script>");

/**
 * A document's page when its layouts are the build's: the payload that the browser gets, with only
 * the page's segment, and the built segment of each layout. See `builtPage` in the rsc entry.
 */
export type BuiltPage = { payload: Payload; layouts: BuiltSegment[] };

/**
 * The payload that this render reads, and the script that gives the browser the built layouts. Why
 * a new segment for the page: the payload's own is an element of the rsc environment. A client
 * page's segment is only `ClientRoute`, which this environment makes as the browser does.
 */
function withLayouts(
	{ payload }: BuiltPage,
	ready: readonly Decoded[],
	nonce: string | undefined,
): { payload: Payload; scripts: Uint8Array[] } {
	const page = payload.segments.map((segment) => ({
		id: segment.id,
		key: segment.key,
		element: <ClientRoute id={payload.leaf.id} params={payload.leaf.params} />,
	}));
	return {
		payload: { ...payload, segments: [...ready.map((layout) => layout.segment), ...page] },
		scripts: [
			encoder.encode(`<script${nonce == null ? "" : ` nonce="${nonce}"`}>`),
			BUILT_OPEN,
			...ready.flatMap((layout, index) =>
				index === 0 ? [layout.text] : [BUILT_NEXT, layout.text],
			),
			BUILT_CLOSE,
		],
	};
}

/** Puts the request's nonce in place of the placeholder in a prelude. With no nonce, it removes the attribute. */
function withNonce(
	prelude: string,
	{ placeholder, nonce }: { placeholder: string; nonce: string | undefined },
): string {
	return prelude.replaceAll(` nonce="${placeholder}"`, nonce == null ? "" : ` nonce="${nonce}"`);
}

/**
 * The document of a PPR shell: the prelude goes out at once, and the resumed holes follow on the
 * same response, with the Flight data. With `built`, the render reads the build's layouts and decodes
 * no Flight, and `flight` holds only what the request adds.
 */
export async function resumeHtml({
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
	built?: BuiltPage | undefined;
}): Promise<ReadableStream<Uint8Array>> {
	const head = encoder.encode(withNonce(shell.prelude, { placeholder: shell.placeholder, nonce }));
	if (built == null) {
		const [forHtml, forBrowser] = flight.tee();
		const html = resume(root(forHtml), postponed, { nonce, onError });
		return withFlight({ head, html, flight: forBrowser, nonce });
	}
	const layouts = await Promise.all(built.layouts.map(async (layout) => decodedSegment(layout)));
	const page = withLayouts(built, layouts, nonce);
	const html = resume(root(fulfilled(page.payload)), postponed, { nonce, onError });
	return withFlight({ head, html, flight, scripts: page.scripts, nonce });
}
