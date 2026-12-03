import type { ReactNode } from "react";

import { ContactForm } from "./contact-form.tsx";
import type { ActionData } from "./contact-form.tsx";

/** Handles the form's POST. The form works with no JavaScript too. */
export async function action({ formData }: { formData: FormData }): Promise<ActionData> {
	const email = formData.get("email");
	if (typeof email !== "string" || !email.includes("@")) {
		return { error: "Enter an email address." };
	}
	return { sent: email };
}

export default function Contact({ actionData }: { actionData: ActionData | undefined }): ReactNode {
	return (
		<>
			<h1 className="text-3xl font-medium">Contact</h1>
			{actionData != null && "sent" in actionData ? (
				<p role="status">Thanks. We will write to {actionData.sent}.</p>
			) : (
				<ContactForm actionData={actionData} />
			)}
		</>
	);
}
