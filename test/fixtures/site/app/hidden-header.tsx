import type { ReactNode } from "react";

/** A prerendered page that asks not to be indexed with a header, not a tag. */
export function headers(): HeadersInit {
	return { "x-robots-tag": "noindex" };
}

export default function HiddenHeader(): ReactNode {
	return <h1>Hidden by header</h1>;
}
