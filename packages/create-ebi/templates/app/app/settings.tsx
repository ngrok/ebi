import type { ReactNode } from "react";

import { SettingsForm } from "./settings-form.tsx";
import type { ActionData } from "./settings-form.tsx";

/** A server route: its `action` handles the form's POST, with or without JavaScript. */
export async function action({ formData }: { formData: FormData }): Promise<ActionData> {
	const name = formData.get("name");
	if (typeof name !== "string" || name.trim() === "") {
		return { error: "Enter a team name." };
	}
	return { saved: name.trim() };
}

export default function Settings({
	actionData,
}: {
	actionData: ActionData | undefined;
}): ReactNode {
	return (
		<>
			<h1 className="text-3xl font-medium">Settings</h1>
			<SettingsForm actionData={actionData} />
		</>
	);
}
