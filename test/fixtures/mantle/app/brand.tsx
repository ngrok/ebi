import { Button } from "@ngrok/mantle/button";
import { Moon } from "@phosphor-icons/react/dist/ssr";
import type { ReactNode } from "react";

/** A prerendered page under the dark layout, as a brand or launch page has. */
export default function Brand(): ReactNode {
	return (
		<main className="p-4">
			<h1 className="text-2xl font-medium" id="title">
				Brand
			</h1>
			<Button type="button" id="primary" appearance="filled" intent="neutral" icon={<Moon />}>
				Launch
			</Button>
		</main>
	);
}
