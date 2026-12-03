"use client";

import { useNavigation } from "@ngrok/ebi/client";
import { Button } from "@ngrok/mantle/button";
import { Input } from "@ngrok/mantle/input";
import { Label } from "@ngrok/mantle/label";
import type { ReactNode } from "react";

export type ActionData = { error: string } | { saved: string };

/**
 * The form posts to the page's `action`. Why a client component: mantle's `Label` handles a mouse
 * event, so a server component cannot render it.
 */
export function SettingsForm({ actionData }: { actionData: ActionData | undefined }): ReactNode {
	const navigation = useNavigation();
	return (
		<form method="post" className="max-w-sm space-y-2">
			<Label htmlFor="name">Team name</Label>
			<Input id="name" name="name" />
			{actionData != null && "error" in actionData ? <p role="alert">{actionData.error}</p> : null}
			{actionData != null && "saved" in actionData ? (
				<p role="status">Saved {actionData.saved}.</p>
			) : null}
			<Button
				type="submit"
				appearance="filled"
				intent="neutral"
				isLoading={navigation.state === "submitting"}
			>
				Save
			</Button>
		</form>
	);
}
