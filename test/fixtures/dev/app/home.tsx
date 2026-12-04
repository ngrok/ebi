import type { ReactNode } from "react";

import { Counter } from "./counter.tsx";
import { Reload } from "./reload.tsx";

export default function Home(): ReactNode {
	return (
		<main>
			<h1 id="server-text">home v1</h1>
			<Counter id="page-counter" />
			<p id="note">note v1</p>
			<Reload />
		</main>
	);
}
