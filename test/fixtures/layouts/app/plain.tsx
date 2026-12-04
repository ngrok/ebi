import type { ReactNode } from "react";

import { plainQuery } from "./queries.ts";
import { Show } from "./show.tsx";

/** Why `isFrozen`: the server and the browser must get the same params object, not only the same values. */
export default function Plain({ params }: { params: object }): ReactNode {
	return (
		<>
			<Show query={plainQuery} />
			<b id="params">{Object.isFrozen(params) ? "frozen" : "open"}</b>
		</>
	);
}
