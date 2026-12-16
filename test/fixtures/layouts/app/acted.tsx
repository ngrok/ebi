import type { ReactNode } from "react";

export { PageBoundary as ErrorBoundary } from "./boundary.tsx";

/** Refuses each post. */
export function action(): never {
	// oxlint-disable-next-line typescript/only-throw-error -- an action throws a `Response` for its status.
	throw new Response("invalid", { status: 422 });
}

/** A page with its own error boundary and a form that posts to its action. */
export default function Acted(): ReactNode {
	return (
		<form method="post" id="act">
			<button type="submit">Send</button>
		</form>
	);
}
