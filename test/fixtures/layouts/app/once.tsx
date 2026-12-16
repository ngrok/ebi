import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { Items } from "./items.tsx";

/** Why an iterator: one render of the document uses it up, so a second render shows `empty`. */
export function loader(): Iterator<string> {
	return ["pear"].values();
}

/** A layout with no boundary for its page. */
export default function Once(): ReactNode {
	return (
		<>
			<Items />
			<Outlet />
		</>
	);
}
