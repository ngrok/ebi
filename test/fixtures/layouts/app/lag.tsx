import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { LateReader } from "./late-reader.tsx";

/** A layout that reads its late query with no boundary. */
export default function Lag(): ReactNode {
	return (
		<>
			<LateReader />
			<Outlet />
		</>
	);
}
