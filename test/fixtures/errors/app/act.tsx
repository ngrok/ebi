import type { ReactNode } from "react";

import { FetcherForm } from "./act-fetcher.tsx";

/** Throws or returns what the form's `kind` asks for. */
export async function action({ formData }: { formData: FormData }): Promise<Response> {
	const kind = formData.get("kind");
	if (kind === "created") {
		return new Response("made", { status: 201, headers: { location: "/docs/act/1" } });
	}
	// Why returned: a raw 409, such as an edit conflict, is the action's error to show, not another build.
	if (kind === "conflict") {
		return new Response("Edit conflict", { status: 409 });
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
		: kind === "unauthorized"
			? new Response("who", {
					status: 401,
					headers: { "www-authenticate": 'Bearer realm="ebi"' },
				})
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
			{/* Why: an action's own 401 is its error to show, not a session that ended. */}
			<form method="post" id="unauthorized">
				<input type="hidden" name="kind" value="unauthorized" />
				<button type="submit">Sign</button>
			</form>
			{/* Why `/docs`: its route has no action, so the server answers a raw 405. */}
			<form method="post" id="no-action" action="/docs">
				<button type="submit">Nowhere</button>
			</form>
			<form method="post" id="created">
				<input type="hidden" name="kind" value="created" />
				<button type="submit">Create</button>
			</form>
			<form method="post" id="conflict">
				<input type="hidden" name="kind" value="conflict" />
				<button type="submit">Save</button>
			</form>
			<FetcherForm id="fetcher" kind="forbidden" />
			<FetcherForm id="fetcher-conflict" kind="conflict" />
			<FetcherForm id="fetcher-no-action" kind="forbidden" action="/docs" />
			<FetcherForm id="fetcher-created" kind="created" />
		</>
	);
}
