"use client";
// `useNonce` and its context. Why a client module: `@ngrok/ebi/client` loads in the rsc environment too, and React there has no `createContext`.
import { createContext, use } from "react";

/** The nonce of the document. The server and the browser entries provide it. */
export const NonceContext = createContext<string | undefined>(undefined);

/** The global that the bootstrap script sets to its own nonce. */
export const DOCUMENT_NONCE = "__ebiNonce";

/**
 * The CSP nonce of the document, for an inline script that a client component renders, such as the
 * theme script of a client root layout. It is the value of `nonce()` from `@ngrok/ebi/server`: in a
 * prerender a placeholder that each request of a PPR shell fills in, and `undefined` when the host
 * sends no nonce. In the browser it is the nonce of the document.
 *
 * Give it only to a `nonce` prop. Do not branch on it: in a prerender it is the placeholder, so a
 * branch renders as with a nonce, also for a request that has none.
 *
 * @example
 * <script nonce={useNonce()}>{themeScript}</script>
 */
export function useNonce(): string | undefined {
	return use(NonceContext);
}

/**
 * The nonce of the document in the browser: the one the bootstrap script had. Why not a query for
 * any `script[nonce]`: raw HTML can put a script with another nonce before ebi's scripts.
 */
export function documentNonce(): string | undefined {
	const value: unknown = Reflect.get(globalThis, DOCUMENT_NONCE);
	return typeof value === "string" && value !== "" ? value : undefined;
}
