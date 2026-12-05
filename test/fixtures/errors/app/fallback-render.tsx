import type { ReactNode } from "react";

/** A page with no boundary whose component throws: its layout's boundary renders. */
export function headers(): HeadersInit {
	return { "x-view": "leaf" };
}

export default function FallbackRender(): ReactNode {
	throw new Error("the page failed to render");
}
