import type { ReactNode } from "react";

import { FetcherForm } from "./act-fetcher.tsx";

/** Throws or returns what the form's `kind` asks for. */
export async function action({ formData }: { formData: FormData }): Promise<Response> {
	const kind = formData.get("kind");
	if (kind === "created") {
		return new Response("made", { status: 201, headers: { location: "/docs/act/1" } });
	}
	if (kind === "read") {
		// Why: an action can read an upstream error, as to log it, before it throws it.
		const upstream = new Response("invalid", { status: 422 });
		await upstream.text();
		// oxlint-disable-next-line typescript/only-throw-error -- an action throws a `Response` for its status.
		throw upstream;
	}
	// oxlint-disable-next-line typescript/only-throw-error -- an action throws a `Response` for its status.
	throw kind === "forbidden"
		? new Response("no", { status: 403 })
		: kind === "busy"
			? new Response("later", {
					status: 429,
					headers: {
						"retry-after": "5",
						"set-cookie": "tries=1; Path=/",
						// Why: these are for the body that the error page replaces.
						"cache-control": "public, max-age=60",
						location: "/docs",
					},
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
