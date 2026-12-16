import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { hold, starts } from "./held.ts";

await hold();

/** Shows the time between the first and the last start of a `held` module on the server. */
export function ErrorBoundary(): ReactNode {
	return <p id="held-spread">{Math.round(Math.max(...starts) - Math.min(...starts))}</p>;
}

export default function HeldOuter(): ReactNode {
	return <Outlet />;
}
