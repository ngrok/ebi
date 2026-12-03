import { isbot } from "isbot";
import type { ReactNode } from "react";

import { redirect } from "../../../../dist/server/index.js";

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

export default function Contact({ actionData }: { actionData?: { error?: string } }): ReactNode {
	return (
		<>
			<h1>Contact</h1>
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
