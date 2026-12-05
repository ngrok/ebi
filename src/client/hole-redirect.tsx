"use client";
// The segment of a `dynamic` route that redirected after the PPR shell went out. Why its own module:
// only a page that redirects loads it.
import { useEffect } from "react";
import type { ReactNode } from "react";

import { useNavigate } from "./router.js";

/**
 * The segment of a `dynamic` route whose loader redirected after the PPR shell went out. With JS, the
 * router follows the redirect, with a document load for `reload` or another origin. With no JS, the
 * `<meta>` in `<noscript>` does: the parser reads it only when scripts are off.
 */
export function HoleRedirect({ to, reload }: { to: string; reload: boolean }): ReactNode {
	const navigate = useNavigate();
	useEffect(() => {
		if (reload || new URL(to, location.href).origin !== location.origin) {
			location.replace(to);
		} else {
			navigate(to, { replace: true });
		}
	}, [navigate, to, reload]);
	return (
		<noscript>
			<meta httpEquiv="refresh" content={`0;url=${to}`} />
		</noscript>
	);
}
