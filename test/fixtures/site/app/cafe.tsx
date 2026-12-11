import type { ReactNode } from "react";

import { Link } from "../../../../dist/client/index.js";

/** A page whose path a request never spells as the table does: the URL parser gives `/caf%C3%A9`. */
export default function Cafe(): ReactNode {
	return (
		<>
			<h1>Café</h1>
			<Link id="dish-link" to="/café/té">
				Té
			</Link>
		</>
	);
}
