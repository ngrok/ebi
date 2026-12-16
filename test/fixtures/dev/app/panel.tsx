import { useState } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";

/** A client layout with state, so an edit shows whether Fast Refresh keeps it. */
export default function Panel(): ReactNode {
	const [count, setCount] = useState(0);
	return (
		<section>
			<p id="panel-text">panel v1</p>
			<button
				id="panel-counter"
				type="button"
				onClick={() => {
					setCount(count + 1);
				}}
			>
				panel {count}
			</button>
			<Outlet />
		</section>
	);
}
