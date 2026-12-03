import type { ReactNode } from "react";

export default function About(): ReactNode {
	return (
		<>
			<h1 className="text-3xl font-medium">About</h1>
			<p>
				A second prerendered page. A hover on its link prefetches it, so the click needs no request.
			</p>
		</>
	);
}
