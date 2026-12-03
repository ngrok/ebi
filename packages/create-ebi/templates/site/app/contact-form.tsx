"use client";

import { Button } from "@ngrok/mantle/button";
import { Input } from "@ngrok/mantle/input";
import { Label } from "@ngrok/mantle/label";
import type { ReactNode } from "react";

export type ActionData = { error: string } | { sent: string };

/**
 * The form posts to the page's `action`. Why a client component: mantle's `Label` handles a mouse
 * event, so a server component cannot render it.
 */
export function ContactForm({ actionData }: { actionData: ActionData | undefined }): ReactNode {
	return (
		<form method="post" className="max-w-sm space-y-2">
			<Label htmlFor="email">Email</Label>
			<Input id="email" name="email" type="email" />
			{actionData != null && "error" in actionData ? <p role="alert">{actionData.error}</p> : null}
			<Button type="submit" appearance="filled" intent="neutral">
				Send
			</Button>
		</form>
	);
}
