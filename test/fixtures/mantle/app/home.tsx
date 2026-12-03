import { Button } from "@ngrok/mantle/button";
import { Globe } from "@phosphor-icons/react/dist/ssr";
import type { ReactNode } from "react";

import { ThemeIsland } from "./theme-island.tsx";

/** A prerendered page: the build writes its HTML with no cookie. */
export default function Home(): ReactNode {
	return (
		<>
			<h1 className="text-2xl font-medium tracking-wide" id="title">
				Home
			</h1>
			<Button
				type="button"
				id="primary"
				appearance="filled"
				intent="neutral"
				icon={<Globe id="icon" />}
			>
				Deploy
			</Button>
			<ThemeIsland />
		</>
	);
}
