import type { ReactNode } from "react";

import { Link } from "../../../../dist/client/index.js";
import { Link as CompatLink } from "../../../../dist/compat/react-router.js";
import type { HeadersArgs, MetaDescriptor } from "../../../../dist/core/index.js";

/** The deepest `headers` wins; it keeps the root's font preload from `parentHeaders`. */
export function headers({ parentHeaders }: HeadersArgs): HeadersInit {
	return [...parentHeaders, ["x-page", "about"]];
}

export function meta(): MetaDescriptor[] {
	// Why a stylesheet after a canonical link: the router keys each head tag, and a click must not
	// hand the stylesheet's React key to the canonical link.
	return [
		{ tagName: "link", rel: "canonical", href: "https://example.com/about" },
		{ tagName: "link", rel: "stylesheet", precedence: "default", href: "data:text/css,h1{}" },
		{ title: "About" },
	];
}

export default function About(): ReactNode {
	return (
		<>
			<h1>About</h1>
			{/* The `preventScrollReset` checks of links. The nav has the one of `navigate()`. */}
			<Link id="keep-scroll-link" to="/pricing" preventScrollReset>
				Pricing, same offset
			</Link>
			<CompatLink id="keep-scroll-compat" to="/pricing" preventScrollReset>
				Pricing, same offset, React Router's link
			</CompatLink>
			{/* The `viewTransition` checks of links. The nav has the one of `navigate()`. */}
			<Link id="vt-link" to="/pricing" viewTransition>
				Pricing, in a view transition
			</Link>
			<CompatLink id="vt-compat" to="/pricing" viewTransition>
				Pricing, in a view transition, React Router's link
			</CompatLink>
			{/* Why: a redirect keeps the offset too. */}
			<CompatLink id="keep-scroll-moved" to="/moved" preventScrollReset>
				Moved, same offset
			</CompatLink>
			{/* Why: a fragment that the page shows wins over the offset, as in React Router. */}
			<Link id="keep-scroll-hash" to="/pricing" hash="plans" preventScrollReset>
				Plans
			</Link>
			{/* Why tall: the scroll checks need a page that keeps an offset. */}
			<div style={{ height: 3000 }} />
		</>
	);
}
