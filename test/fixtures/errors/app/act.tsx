import type { ReactNode } from "react";

import { FetcherForm } from "./act-fetcher.tsx";

/** Throws or returns what the form's `kind` asks for. */
export function action({ formData }: { formData: FormData }): Response {
	const kind = formData.get("kind");
	if (kind === "created") {
		return new Response("made", { status: 201, headers: { location: "/docs/act/1" } });
	}
	// oxlint-disable-next-line typescript/only-throw-error -- an action throws a `Response` for its status.
	throw kind === "forbidden"
		? new Response("no", { status: 403 })
		: kind === "busy"
			? new Response("later", {
					status: 429,
					headers: { "retry-after": "5", "set-cookie": "tries=1; Path=/" },
				})
			: kind === "reset"
				? new Response(null, { status: 205 })
				: new Error("the mail server is down");
}

export default function Act(): ReactNode {
	return (
		<>
			<h1 id="act">Act</h1>
			<form method="post" id="error">
				<input type="hidden" name="kind" value="error" />
				<button type="submit">Fail</button>
			</form>
			<form method="post" id="forbidden">
				<input type="hidden" name="kind" value="forbidden" />
				<button type="submit">Forbid</button>
			</form>
			<FetcherForm />
		</>
	);
}
