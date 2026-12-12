import { Button } from "@ngrok/mantle/button";
import { Label } from "@ngrok/mantle/label";
import { User } from "@phosphor-icons/react/dist/ssr";
import type { ReactNode } from "react";

import { ThemeIsland } from "./theme-island.tsx";

/** A page that the server renders for each request, so its HTML carries the request's theme. */
export default function Account(): ReactNode {
	return (
		<>
			<h1 className="text-2xl font-medium tracking-wide" id="title">
				Account
			</h1>
			<Button
				type="button"
				id="primary"
				appearance="filled"
				intent="neutral"
				icon={<User id="icon" />}
			>
				Save
			</Button>
			<Label htmlFor="email">Email</Label>
			<input id="email" type="email" />
			<ThemeIsland />
		</>
	);
}
