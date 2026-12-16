// The ssr environment entry: Flight to HTML, the PPR prelude at build time, and resume per request.
import { createFromReadableStream, getClientEntryUrl } from "@vitejs/plugin-rsc/ssr";
import { Suspense, use } from "react";
import type { ReactNode } from "react";
import { preload, preloadModule } from "react-dom";
import { renderToReadableStream, renderToStaticMarkup, resume } from "react-dom/server.edge";
import type { PostponedState } from "react-dom/static";
import { prerender } from "react-dom/static.edge";
import preloads from "virtual:ebi/preloads";

import {
	builtPayload,
	dataPayload,
	DOCUMENT_NONCE,
	documentTags,
	NonceContext,
	PreloadContext,
	Router,
	SEGMENT_FRAME,
} from "../client/router.js";
import type { SentLists } from "../client/router.js";
import { EbiError, errors, setErrorCatalog } from "../core/errors.js";
import { isDocumentTag, segmentHead } from "../core/head.js";
import { decodeErrorDigest, SERVER_ERROR_DIGEST } from "../core/route-error.js";
import { BUILT_DOCUMENT, BUILT_PAGE, DATA_PAGE } from "../core/routes.js";
import type { BuiltPage, DataPage, HoleData, Payload, Segment } from "../core/routes.js";
import { holePayload } from "../client/hole.js";
import { escapeScript, flightScripts, injectFlight, injectScripts } from "./inject-flight.js";
import { queriesHole } from "./queries-hole.js";
import { shellStream } from "./shell-stream.js";

// Why: the router renders here too, and a server error message carries the cause and the fix.
setErrorCatalog(errors);

/**
 * Why the nonce first: `useNonce()` in the browser reads the nonce of this script, which ebi wrote,
 * not of any script on the page, which raw HTML can put first. `currentScript` is `null` in the module.
 */
function bootstrapScriptContent(): string {
	return `self.${DOCUMENT_NONCE}=document.currentScript.nonce;import(${JSON.stringify(getClientEntryUrl())})`;
}

/**
 * Asks the browser for scripts of the client build with the document's HTML. Why: the browser else
 * finds each script only when the script before it runs, one round trip for each step. Why in the
 * render: React writes each one into the head, so a PPR shell holds those of its path.
 */
function preloadScripts(hrefs: readonly string[], nonce: string | undefined): void {
	for (const href of hrefs) {
		// Why `crossOrigin`: the browser loads a module in that mode, and it reuses only a preload of
		// the same mode.
		preloadModule(href, { as: "script", crossOrigin: "", nonce });
	}
}

/**
 * The precedence that plugin-rsc gives the stylesheets of a server component. Why the same one for
 * a client route: React keeps the stylesheets of one precedence together, in the order of the
 * render. With a precedence of its own, a client page's styles would come before those of a server
 * layout above it, and after a navigation they come after.
 */
const STYLE_PRECEDENCE = "vite-rsc/importer-resources";

/**
 * Asks the browser for the module and the `prefetch` chunk of a client route that renders, and
 * returns the route's stylesheets. The segment calls it in its render, and renders the stylesheets
 * with its route. Why the styles: a client route's module loads them only when it runs, after the
 * first paint. Why elements and not React's `preinit`: React gives an element its nonce, and it holds a
 * boundary that shows the route until the route's styles load. Why not a function of each render:
 * React keeps the last value of a context, so that function would keep its request in memory.
 */
function useRouteFiles(routeId: string): ReactNode {
	const nonce = use(NonceContext);
	// Why `Object.hasOwn`: a route id can be the name of an `Object.prototype` member, such as
	// `constructor`, and a read of that name from the list gives the member.
	const files = Object.hasOwn(preloads.routes, routeId) ? preloads.routes[routeId] : undefined;
	preloadScripts(files?.js ?? [], nonce);
	return files?.css.map((href) => {
		// Why: a route that waits, such as for its queries, renders its stylesheets only after the
		// wait, and the browser can load them during it.
		preload(href, { as: "style", crossOrigin: "", nonce });
		return (
			<link
				key={href}
				rel="stylesheet"
				href={href}
				precedence={STYLE_PRECEDENCE}
				crossOrigin=""
				nonce={nonce}
			/>
		);
	});
}

/**
 * The router on a document's payload. Why `read` runs in the render: the Flight client gives the
 * assets of each client module that it decodes to the render that is current, as preloads. `nonce`
 * is what `useNonce()` returns: a request's, or the build's placeholder.
 */
function root(read: () => PromiseLike<Payload>, nonce: string | undefined): ReactNode {
	let payload: PromiseLike<Payload> | undefined;
	function SsrRoot(): ReactNode {
		payload ??= read();
		preloadScripts(preloads.entry, nonce);
		return (
			<NonceContext value={nonce}>
				{/* Why: Vite's loader of a dynamic import adds a route's stylesheet when no stylesheet of
				    that URL is on the page yet, such as for a route that waits for its queries. It gives the
				    stylesheet the nonce of this tag. With no nonce, a policy with a nonce in `style-src`
				    blocks the stylesheet, and the import of the route fails. React puts the tag in the head. */}
				{nonce == null ? null : <meta property="csp-nonce" nonce={nonce} />}
				<PreloadContext value={useRouteFiles}>
					<Router initial={use(payload)} />
				</PreloadContext>
			</NonceContext>
		);
	}
	return <SsrRoot />;
}

/** The router on the payload of a Flight stream. */
function flightRoot(flight: ReadableStream<Uint8Array>, nonce: string | undefined): ReactNode {
	return root(async () => createFromReadableStream<Payload>(flight), nonce);
}

/**
 * Gives an error that ebi wrote its digest, and reports each other error to `report`, or to the log
 * when it is `undefined`.
 */
function onError(error: unknown, report?: (error: unknown) => void): string | undefined {
	const digest =
		typeof error === "object" &&
		error != null &&
		"digest" in error &&
		typeof error.digest === "string"
			? error.digest
			: undefined;
	// A route error response such as `notFound()`: the browser reads the digest. A server error that
	// the Flight render logged keeps its id.
	if (
		digest != null &&
		(digest.startsWith(SERVER_ERROR_DIGEST) || decodeErrorDigest(digest) != null)
	) {
		return digest;
	}
	if (report == null) {
		// oxlint-disable-next-line no-console -- React swallows the error otherwise.
		console.error(error);
	} else {
		report(error);
	}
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
 * Renders the HTML of a Flight payload. `onRenderError` gets each error that a component threw,
 * with the depth of the segment that threw it.
 * `onServerError` reports each such error that the Flight render did not report.
 */
export async function renderHtml(
	flight: ReadableStream<Uint8Array>,
	{
		allReady = false,
		nonce,
		onRenderError,
		onServerError,
	}: {
		allReady?: boolean;
		nonce?: string | undefined;
		onRenderError?: (error: unknown, depth: number | undefined) => void;
		onServerError?: (error: unknown) => void;
	} = {},
): Promise<ReadableStream<Uint8Array>> {
	const [forHtml, forBrowser] = flight.tee();
	const html = await renderToReadableStream(flightRoot(forHtml, nonce), {
		bootstrapScriptContent: bootstrapScriptContent(),
		nonce,
		// A no-JS form POST and a crawler wait for the whole page, so no content sits in hidden segments.
		...(allReady && { progressiveChunkSize: Number.MAX_SAFE_INTEGER }),
		onError(error, info) {
			const digest = onError(error, onServerError);
			onRenderError?.(error, segmentDepth(info.componentStack));
			return digest;
		},
	});
	if (allReady) {
		await html.allReady;
	}
	return html.pipeThrough(injectFlight(forBrowser, { nonce }));
}

/**
 * Renders the HTML of a document from its `DataPage`, with no Flight data: one render, not a Flight
 * render that this render decodes again. The bootstrap script sets the page for the browser first.
 * `queries` settles to the JSON text of the page's queries, or to their Flight data when JSON
 * cannot hold them, as in `resumeBuilt`. The options are those of `renderHtml`.
 */
export async function renderData(
	page: DataPage,
	{
		queries,
		allReady = false,
		nonce,
		onRenderError,
		onServerError,
	}: {
		queries: Promise<string | ReadableStream<Uint8Array>> | null;
		allReady?: boolean;
		nonce?: string | undefined;
		onRenderError?: (error: unknown, depth: number | undefined) => void;
		onServerError?: (error: unknown) => void;
	},
): Promise<ReadableStream<Uint8Array>> {
	const pageText = JSON.stringify(page);
	const sent = queries == null ? null : sentQueries(queries);
	const read = async (): Promise<Payload> => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the text is of a `DataPage`.
		const parsed = JSON.parse(pageText) as DataPage;
		return dataPayload(parsed, sent == null ? null : listsOf(sent));
	};
	const html = await renderToReadableStream(root(read, nonce), {
		bootstrapScriptContent: `self.${DATA_PAGE}=JSON.parse(${scriptString(pageText)});${bootstrapScriptContent()}`,
		nonce,
		...(allReady && { progressiveChunkSize: Number.MAX_SAFE_INTEGER }),
		onError(error, info) {
			const digest = onError(error, onServerError);
			onRenderError?.(error, segmentDepth(info.componentStack));
			return digest;
		},
	});
	if (allReady) {
		await html.allReady;
	}
	// Why `injectScripts`: it writes each script after a whole batch of the HTML, so no script comes
	// before the doctype or splits a tag.
	return html.pipeThrough(
		injectScripts(sent == null ? noScripts() : queryScripts(sent, nonce, DATA_PAGE)),
	);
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
 * `text` as a JS string literal with no `<`, U+2028, or U+2029. Why: the text can come from a
 * visitor, such as a URL or a query's data, and a script must not end, start a comment, or start
 * another script in the HTML parser. Why not only `escapeScript`: a literal with no `<` needs no
 * HTML rule at all, and it does not rely on React's own escape of bootstrap text.
 */
function scriptString(text: string): string {
	return JSON.stringify(text)
		.replaceAll("<", String.raw`\u003c`)
		.replaceAll("\u2028", String.raw`\u2028`)
		.replaceAll("\u2029", String.raw`\u2029`);
}

/** An inline script. Why `escapeScript`: the text can hold `</script`. */
function inlineScript(code: string, nonce: string | undefined): string {
	return `<script${nonce == null ? "" : ` nonce="${nonce}"`}>${escapeScript(code)}</script>`;
}

// Why `fatal`: Flight data can hold bytes that are not text, and a script cannot hold them as text.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * The Flight text of a build's document, the script that gives it to the browser, and the place of
 * that script in the prelude: before the script that starts the app. Why there: the browser can run
 * the app as soon as it has that script, and the app reads the text then. A script after it can
 * arrive in a later packet.
 *
 * `undefined` when the data holds bytes that are not text, and when the prelude has no script that
 * starts the app, such as an empty prelude: a script before the doctype puts the document in quirks
 * mode.
 */
function builtDocument(
	prelude: string,
	flight: Uint8Array,
	placeholder: string,
): { flight: string; script: string; at: number } | undefined {
	const end = prelude.lastIndexOf(`${bootstrapScriptContent()}</script>`);
	const at = end === -1 ? -1 : prelude.lastIndexOf("<script", end);
	if (at === -1) {
		return undefined;
	}
	try {
		const text = utf8.decode(flight);
		return {
			flight: text,
			script: inlineScript(`self.${BUILT_DOCUMENT}=${JSON.stringify(text)}`, placeholder),
			at,
		};
	} catch {
		return undefined;
	}
}

/**
 * The first tag of the segments that React refuses to render, as the detail of `EBI_META_TAG`: its
 * route, its keys, and React's message. Why a render of each tag: React's error names neither the
 * route nor the tag, and a build that stops must say which `meta` to fix.
 */
function refusedTag(segments: readonly Pick<Segment, "id" | "head">[]): string | undefined {
	const lists = segments.map((segment) => segment.head);
	for (const [depth, { id }] of segments.entries()) {
		// Why `segmentHead`: a tag that a deeper route replaces does not render, so it is not the cause.
		for (const descriptor of segmentHead(lists, depth)) {
			try {
				renderToStaticMarkup(documentTags([{ id, head: [descriptor] }]));
			} catch (error) {
				const keys = Object.keys(descriptor)
					.map((key) => `\`${key}\``)
					.join(", ");
				return `route \`${id}\`, the tag with ${keys}: ${error instanceof Error ? error.message : String(error)}`;
			}
		}
	}
	return undefined;
}

/**
 * The HTML of the document tags of a page's segments, outer layout first. Why React's own render:
 * the browser's React takes a tag in the head as its own only when the tag matches the element that
 * the router renders, and React decides the name and the text of each attribute. A tag that React
 * refuses, such as a `<meta>` with text as its `style`, throws `EBI_META_TAG`.
 */
export function tagsHtml(segments: readonly Pick<Segment, "id" | "head">[]): string {
	try {
		return renderToStaticMarkup(documentTags(segments));
	} catch (error) {
		// Why only here: a render that fails is the only one that pays for the search.
		const detail = refusedTag(segments);
		if (detail == null) {
			throw error;
		}
		throw new EbiError({ code: "EBI_META_TAG", detail });
	}
}

/**
 * The tag that stands in for the document's tags in the prerender of a shell. React writes it where
 * it writes a document's tags, so the build finds that place in the prelude. `mark` is random text.
 */
function tagsMark(mark: string): string {
	return `<meta name="${mark}"/>`;
}

/**
 * The segments of a shell's prerender: the mark in place of each document tag. Each other tag stays
 * with its segment. Why: one shell serves each request, and each request has its own tags.
 */
function withTagsMark(segments: Segment[], mark: string): Segment[] {
	return segments.map((segment, depth) => ({
		...segment,
		head: [
			...(depth === 0 ? [{ name: mark }] : []),
			...(segment.head ?? []).filter((descriptor) => !isDocumentTag(descriptor)),
		],
	}));
}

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
	reusable,
	placeholder,
}: {
	flight: Uint8Array<ArrayBuffer>;
	/** The Flight render reached `dynamic()`, so its data has open holes. */
	partial: boolean;
	/** The id of each route of the page that declares queries. */
	queries: readonly string[];
	/** A request can take its layouts from this document (see `BuiltPage`). */
	reusable: boolean;
	/** What `nonce()` returned in the prerender. */
	placeholder: string;
}): Promise<{
	prelude: string;
	postponed: PostponedState | null;
	/** The document for `resumeBuilt`, when `reusable` and the shell has HTML. */
	built?: { flight: string; script: string; at: number } | undefined;
	/**
	 * Where the document's tags go in the prelude of a shell, and the HTML of the build's tags.
	 * `prelude` holds no document tag. `undefined` when the prelude has no head: the request's render
	 * then writes the whole document.
	 */
	tags?: { at: number; html: string } | undefined;
} | null> {
	const controller = new AbortController();
	/** The page can get a shell, which holds no document tag. */
	const shell = partial || queries.length > 0;
	let segments: Segment[] = [];
	const read = async (): Promise<Payload> => {
		const stream = bytesStream(flight);
		const payload = await createFromReadableStream<Payload>(partial ? holdOpen(stream) : stream);
		if (!shell) {
			return payload;
		}
		({ segments } = payload);
		return {
			...payload,
			...(queries.length > 0 && { queries: queries.map((id) => ({ id, entries: queriesHole() })) }),
			segments: withTagsMark(segments, placeholder),
		};
	};
	const mark = tagsMark(placeholder);
	const pending = prerender(root(read, placeholder), {
		...PRERENDER_OPTIONS,
		signal: controller.signal,
		onError(error) {
			if (!controller.signal.aborted) {
				onError(error);
			}
		},
	});
	if (shell) {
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
		if (prelude == null) {
			return null;
		}
		const at = prelude.indexOf(mark);
		const shown = at === -1 ? prelude : prelude.slice(0, at) + prelude.slice(at + mark.length);
		return {
			prelude: shown,
			postponed: result.postponed,
			built: reusable ? builtDocument(shown, flight, placeholder) : undefined,
			...(at !== -1 && { tags: { at, html: tagsHtml(segments) } }),
		};
	}
	// A static page carries its own Flight data for hydration.
	const withData = result.prelude.pipeThrough(injectFlight(bytesStream(flight)));
	const page = await new Response(withData).text();
	return {
		// Why drop the placeholder: app-server trusts the inline scripts of a static page by their hashes.
		// Why the tags first: a page whose hole did not render is static, its prerender has the mark,
		// and a tag can have the placeholder as its `nonce`.
		prelude: withNonce(shell ? page.replace(mark, () => tagsHtml(segments)) : page, {
			placeholder,
			nonce: undefined,
		}),
		postponed: null,
	};
}

export async function resumeHtml(
	flight: ReadableStream<Uint8Array>,
	{
		postponed,
		nonce,
		onServerError,
	}: {
		postponed: PostponedState;
		nonce?: string | undefined;
		onServerError?: (error: unknown) => void;
	},
): Promise<ReadableStream<Uint8Array>> {
	const [forHtml, forBrowser] = flight.tee();
	const resumed = await resume(flightRoot(forHtml, nonce), postponed, {
		nonce,
		onError: (error) => onError(error, onServerError),
	});
	return resumed.pipeThrough(injectFlight(forBrowser, { nonce }));
}

const encoder = new TextEncoder();

/** @yields Nothing. */
async function* noScripts(): AsyncGenerator<Uint8Array, void, undefined> {
	// A document with no queries sends no script after its HTML.
}

/** The queries of a `BuiltPage` for the two readers: their JSON text, or one Flight stream for each. */
type SentQueries =
	| { text: string }
	| { forHtml: ReadableStream<Uint8Array>; forBrowser: ReadableStream<Uint8Array> };

/** The queries of a document for its two readers. Why a tee: the HTML render reads them too. */
async function sentQueries(
	queries: Promise<string | ReadableStream<Uint8Array>>,
): Promise<SentQueries> {
	const data = await queries;
	if (typeof data === "string") {
		return { text: data };
	}
	const [forHtml, forBrowser] = data.tee();
	return { forHtml, forBrowser };
}

/**
 * The lists of the queries for the HTML render. Call it in the render: the Flight client gives each
 * preload of the data that it decodes to the render that is current.
 */
async function listsOf(sent: Promise<SentQueries>): Promise<SentLists> {
	const data = await sent;
	return "text" in data
		? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the rsc side wrote this JSON from its entries.
			(JSON.parse(data.text) as SentLists)
		: createFromReadableStream<SentLists>(data.forHtml);
}

/**
 * The scripts that give a document's queries to the browser. `page` is the global of the page,
 * whose `sent` gets the queries: `BUILT_PAGE` or `DATA_PAGE`.
 *
 * @yields The script that pushes to `sent`, then one script for each chunk of Flight data.
 */
async function* queryScripts(
	sent: Promise<SentQueries>,
	nonce: string | undefined,
	page: string,
): AsyncGenerator<Uint8Array, void, undefined> {
	const data = await sent;
	if ("text" in data) {
		yield encoder.encode(inlineScript(`self.${page}.sent.push(${scriptString(data.text)})`, nonce));
		return;
	}
	// Why 0: the browser then reads the queries from the Flight data.
	yield encoder.encode(inlineScript(`self.${page}.sent.push(0)`, nonce));
	yield* flightScripts(data.forBrowser, nonce);
}

/**
 * The document of a PPR shell whose layouts are the build's (see `BuiltPage`): the prelude and the
 * page go out at once, and the queries and the resumed holes follow, each when it is ready. The
 * request renders no Flight.
 *
 * `built` is the Flight text of the build's document, and the place of the page's script in the
 * prelude: before the script that starts the app, which reads it. Why a decode of the text for each
 * request: a decoded value can hold state, such as an iterator that one render uses up. `queries`
 * settles to the JSON text of the document's queries, or to their Flight data when JSON cannot hold
 * them. Why the render parses the text of the page and of the queries: it then reads the values
 * that the browser reads.
 */
export function resumeBuilt({
	shell,
	postponed,
	nonce,
	tags,
	onServerError,
	built: built_,
	page,
	queries,
	holes,
}: {
	shell: ShellPrelude;
	postponed: PostponedState;
	nonce?: string | undefined;
	/** The HTML of the request's document tags. */
	tags?: string | undefined;
	/** Reports each error of the HTML render. No Flight render reports it first. */
	onServerError?: (error: unknown) => void;
	built: { flight: string; at: number };
	page: BuiltPage;
	queries: Promise<string | ReadableStream<Uint8Array>> | null;
	/** The Flight data of a `HoleData`, when the request renders segments (see `BuiltPage.holes`). */
	holes?: ReadableStream<Uint8Array> | undefined;
}): ReadableStream<Uint8Array> {
	const pageText = JSON.stringify(page);
	const head = encoder.encode(
		preludeOf(shell, {
			nonce,
			tags,
			page: {
				at: built_.at,
				script: inlineScript(`self.${BUILT_PAGE}=JSON.parse(${JSON.stringify(pageText)})`, nonce),
			},
		}),
	);
	const sent = queries == null ? undefined : sentQueries(queries);
	const [holesForHtml, holesForBrowser] = holes?.tee() ?? [];
	const read = async (): Promise<Payload> => {
		const built = await createFromReadableStream<Payload>(
			bytesStream(encoder.encode(built_.flight)),
		);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the text is of a `BuiltPage`.
		const parsed = JSON.parse(pageText) as BuiltPage;
		if (holesForHtml != null) {
			// Why the render waits for the segments: the router nests them, and the shell is out already.
			const data = await createFromReadableStream<HoleData>(holesForHtml);
			return holePayload({
				built,
				page: parsed,
				queries: data.queries,
				holes: await data.segments,
			});
		}
		// Why here, in the render: the Flight client gives each preload of the data that it decodes
		// to the render that is current, and a callback runs in the context that made it.
		return builtPayload({ built, page: parsed, lists: sent == null ? null : listsOf(sent) });
	};
	const html = resume(root(read, nonce), postponed, {
		nonce,
		onError: (error) => onError(error, onServerError),
	});
	// Why: React can reject the resume before it calls `onError`, and the body then ends after the
	// shell.
	html.catch((error: unknown) => onServerError?.(error));
	// Why no wait for the render or for the queries: the prelude leaves before the layouts decode,
	// and a boundary that needs no query leaves before the queries settle.
	// Why the hole data alone: it holds the queries of each route too.
	if (holesForBrowser != null) {
		return shellStream(head, html, flightScripts(holesForBrowser, nonce));
	}
	return shellStream(head, html, sent == null ? undefined : queryScripts(sent, nonce, BUILT_PAGE));
}

/**
 * Puts the request's nonce in place of the placeholder in a prelude. With no nonce, it removes the
 * attribute, and the tag that gives the nonce to Vite's loader (see `SsrRoot`), which then says nothing.
 */
function withNonce(
	prelude: string,
	{ placeholder, nonce }: { placeholder: string; nonce: string | undefined },
): string {
	if (nonce == null) {
		return prelude
			.replace(`<meta property="csp-nonce" nonce="${placeholder}"/>`, "")
			.replaceAll(` nonce="${placeholder}"`, "");
	}
	return prelude.replaceAll(` nonce="${placeholder}"`, ` nonce="${nonce}"`);
}

/** The prelude of a shell, and where its document tags go, if it has a head. */
type ShellPrelude = {
	prelude: string;
	placeholder: string;
	tags?: { at: number } | undefined;
};

/**
 * The prelude of a shell for a request: with the request's nonce, with the HTML of the request's
 * document tags in the head, and with the script of a `BuiltPage` before the script that starts the
 * app. Why the nonce goes into each part of the prelude apart: the text of a tag, such as a title,
 * and the text of the page must not get the nonce.
 */
function preludeOf(
	{ prelude, placeholder, tags: place }: ShellPrelude,
	{
		nonce,
		tags = "",
		page,
	}: {
		nonce: string | undefined;
		tags?: string | undefined;
		page?: { at: number; script: string } | undefined;
	},
): string {
	// The head comes before the script that starts the app, so the tags come first.
	const inserts = [
		...(place == null ? [] : [{ at: place.at, text: tags }]),
		...(page == null ? [] : [{ at: page.at, text: page.script }]),
	];
	let out = "";
	let from = 0;
	for (const { at, text } of inserts) {
		out += withNonce(prelude.slice(from, at), { placeholder, nonce }) + text;
		from = at;
	}
	return out + withNonce(prelude.slice(from), { placeholder, nonce });
}

/** The prelude goes out at once; the resumed holes follow on the same response. */
export function stitch(
	shell: ShellPrelude,
	rest: Promise<ReadableStream<Uint8Array>>,
	{ nonce, tags }: { nonce?: string | undefined; tags?: string | undefined } = {},
): ReadableStream<Uint8Array> {
	const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
	const writer = writable.getWriter();
	void (async () => {
		await writer.write(encoder.encode(preludeOf(shell, { nonce, tags })));
		writer.releaseLock();
		await (await rest).pipeTo(writable);
	})().catch(async (error: unknown) => writable.abort(error));
	return readable;
}
