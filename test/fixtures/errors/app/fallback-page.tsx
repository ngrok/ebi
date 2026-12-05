import type { ReactNode } from "react";

/** A page with no boundary whose loader throws a 503: its layout's boundary renders. */
export function loader(): never {
	throw new Response(null, { status: 503, headers: { "x-cause": "down" } });
}

export function headers(): HeadersInit {
	return { "x-view": "leaf" };
}

export default function FallbackPage(): ReactNode {
	return <h1>Fallback page</h1>;
}
