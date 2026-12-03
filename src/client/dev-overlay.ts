// The dev error overlay: Vite's own overlay, with the code and fix of an `EbiError`. The router loads
// this module only in development.
import { overlayMessage } from "../core/errors.js";

type ViteClient = {
	ErrorOverlay: new (error: { message: string; stack: string; plugin: string }) => HTMLElement;
};

/** Opens Vite's error overlay for an error that a route threw. */
export async function showDevOverlay({
	message,
	stack,
}: {
	message: string;
	stack?: string;
}): Promise<void> {
	// Why a variable: the module exists only on the Vite dev server, so the bundler must not resolve it.
	const viteClient = `${import.meta.env.BASE_URL}@vite/client`;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, eslint/no-inline-comments -- Vite's client module exports `ErrorOverlay`; Vite reads `@vite-ignore` only inside the call.
	const { ErrorOverlay } = (await import(/* @vite-ignore */ viteClient)) as ViteClient;
	for (const shown of document.querySelectorAll("vite-error-overlay")) {
		shown.remove();
	}
	document.body.append(
		new ErrorOverlay({ message: overlayMessage(message), stack: stack ?? "", plugin: "ebi" }),
	);
}
