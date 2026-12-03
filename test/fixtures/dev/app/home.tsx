import type { ReactNode } from "react";

import { Counter } from "./counter.tsx";

export default function Home(): ReactNode {
	return (
		<main>
			<h1 id="server-text">home v1</h1>
			<Counter id="page-counter" />
		</main>
	);
}
