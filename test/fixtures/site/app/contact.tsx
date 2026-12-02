import type { ReactNode } from "react";

import { redirect } from "../../../../dist/server/index.js";

export async function action({ formData }: { formData: FormData }): Promise<unknown> {
	const email = formData.get("email");
	if (typeof email !== "string" || !email.includes("@")) {
		return { error: "Enter an email address." };
	}
	return redirect("/thanks", 303);
}

export default function Contact({ actionData }: { actionData?: { error?: string } }): ReactNode {
	return (
		<>
			<h1>Contact</h1>
			<form method="post">
				<input name="email" aria-label="Email" />
				<button type="submit">Send</button>
			</form>
			{actionData?.error == null ? null : <p id="error">{actionData.error}</p>}
		</>
	);
}
