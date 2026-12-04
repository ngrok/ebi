import type { ReactNode } from "react";

import { hold } from "./held-note.tsx";

/** A client route under the `held` layout. A check holds its render, so a navigation to it waits. */
export default function Late(): ReactNode {
	hold("late");
	return (
		<h1 id="held-page" data-page="late">
			Late
		</h1>
	);
}
