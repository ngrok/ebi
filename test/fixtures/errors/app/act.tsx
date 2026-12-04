import type { ReactNode } from "react";

/** Throws what the form asks for: an `Error`, or a 403 `Response`. */
export function action({ formData }: { formData: FormData }): never {
	if (formData.get("kind") === "forbidden") {
		// oxlint-disable-next-line typescript/only-throw-error -- an action throws a `Response` for its status.
		throw new Response("no", { status: 403 });
	}
	throw new Error("the mail server is down");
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
		</>
	);
}
