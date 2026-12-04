import { createContext, use } from "react";

/** The nonce of the document. The server and the browser entries provide it. */
export const NonceContext = createContext<string | undefined>(undefined);

/**
 * The CSP nonce of the document, for an inline script that a client component renders, such as the
 * theme script of a client root layout. It is the value of `nonce()` from `@ngrok/ebi/server`: in a
 * prerender a placeholder that each request of a PPR shell fills in, and `undefined` when the host
 * sends no nonce. In the browser it is the nonce of the document's scripts.
 *
 * @example
 * <script nonce={useNonce()}>{themeScript}</script>
 */
export function useNonce(): string | undefined {
	return use(NonceContext);
}

/**
 * The nonce of the document's scripts in the browser. Why the property: the browser hides the
 * `nonce` attribute after it loads the page, and keeps the value in `nonce`.
 */
export function documentNonce(): string | undefined {
	const value = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
	return value === "" ? undefined : value;
}
