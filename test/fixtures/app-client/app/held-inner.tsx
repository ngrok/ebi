import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { hold } from "./held.ts";

await hold();

export default function HeldInner(): ReactNode {
	return <Outlet />;
}
