// The development page for a server error. It runs in the rsc and the ssr environments.
import { overlayMessage } from "../core/errors.js";

/**
 * The page for an error that no route handled, in development. The body states the error as text,
 * for a person with no JavaScript and for an agent that reads the response. The script opens Vite's
 * error overlay, and reloads the page after the next server edit. The dev adapter also sends it when
 * the server entry fails to load, such as for a route table that throws.
 */
export function devErrorDocument(error: unknown, nonce: string | undefined): Response {
	const message = overlayMessage(error instanceof Error ? error.message : String(error));
	const details = {
		message,
		stack: error instanceof Error ? (error.stack ?? "") : "",
		plugin: "ebi",
	};
	// Why the escape: the JSON goes inside a script element, which `</script>` would close.
	const json = JSON.stringify(details).replaceAll("<", String.raw`\u003c`);
	const text = message.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
	const script = [
		`import { ErrorOverlay, createHotContext } from "${import.meta.env.BASE_URL}@vite/client";`,
		`document.body.append(new ErrorOverlay(${json}));`,
		'createHotContext("/@ebi/error").on("rsc:update", () => location.reload());',
	].join("\n");
	const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Server error</title></head><body><pre id="ebi-error">${text}</pre><script type="module"${nonce == null ? "" : ` nonce="${nonce}"`}>${script}</script></body></html>`;
	return new Response(html, {
		status: 500,
		headers: { "content-type": "text/html;charset=utf-8", "cache-control": "private, no-store" },
	});
}
