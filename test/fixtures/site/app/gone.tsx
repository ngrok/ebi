import type { ReactNode } from "react";

/** A loader that throws its own `Response`: each kind of request gets it with a private cache header. */
export function loader(): never {
	// oxlint-disable-next-line typescript/only-throw-error -- a loader throws a `Response` to answer with it.
	throw new Response("Gone", { status: 410 });
}

export default function Gone(): ReactNode {
	return <h1>Gone</h1>;
}
