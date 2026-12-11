import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import "./tint.css";

/** A client layout with a rule for an element of the page under it. */
export default function Tint(): ReactNode {
	return <Outlet />;
}
