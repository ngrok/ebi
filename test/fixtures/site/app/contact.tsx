import { isbot } from "isbot";
import type { ReactNode } from "react";

import { redirect } from "../../../../dist/server/index.js";
import { Hold } from "./hold.tsx";

export async function action({ formData }: { formData: FormData }): Promise<unknown> {
	const email = formData.get("email");
	if (typeof email !== "string" || !email.includes("@")) {
		return { error: "Enter an email address." };
	}
	const response = redirect("/thanks", 303);
	// Why: the fixture checks that a redirect keeps its cookie, as after a login.
	response.headers.append("set-cookie", "subscribed=1; Path=/");
	return response;
}

/** Whether the visitor sent the form: the action's cookie, so back after a submit shows new data. */
export function loader({ request }: { request: Request }): { subscribed: boolean } {
	return { subscribed: request.headers.get("cookie")?.includes("subscribed=1") === true };
}

export default function Contact({
	loaderData,
	actionData,
}: {
	loaderData: ReturnType<typeof loader>;
	actionData?: { error?: string };
}): ReactNode {
	return (
		<>
			<h1>Contact</h1>
			<Hold />
			<p id="subscribed">{loaderData.subscribed ? "subscribed" : "not subscribed"}</p>
			{/* Why a package: the Vercel check runs the server build with no `node_modules` beside it, so a package that the rsc build leaves external fails there. */}
			{isbot("Googlebot/2.1") ? <p id="crawlers">Crawlers welcome</p> : null}
			<form method="post">
				<input name="email" aria-label="Email" />
				<button type="submit">Send</button>
			</form>
			{actionData?.error == null ? null : <p id="error">{actionData.error}</p>}
		</>
	);
}
