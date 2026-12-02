import type { ReactNode } from "react";

import { Clock } from "./clock.tsx";

export default function About(): ReactNode {
	return (
		<>
			<h1>About</h1>
			<Clock />
		</>
	);
}
