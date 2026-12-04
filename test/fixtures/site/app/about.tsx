import type { ReactNode } from "react";

export default function About(): ReactNode {
	return (
		<>
			<h1>About</h1>
			{/* Why tall: the scroll checks need a page that keeps an offset. */}
			<div style={{ height: 3000 }} />
		</>
	);
}
