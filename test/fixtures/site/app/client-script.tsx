"use client";
import type { ReactNode } from "react";

import { useNonce } from "../../../../dist/client/index.js";

/** An inline script from a client component, as the theme script of a ported React Router root. */
export function ClientScript(): ReactNode {
	return <script nonce={useNonce()}>{"window.clientScriptRan = true;"}</script>;
}
