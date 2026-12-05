import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import "./wash.css";

/** A server layout between a client layout and a client page, with a rule for the same element. */
export default function Wash(): ReactNode {
	return <Outlet />;
}
