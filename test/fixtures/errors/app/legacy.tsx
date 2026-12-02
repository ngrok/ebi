import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { redirect } from "../../../../dist/server/index.js";

export function loader(): never {
	throw redirect("/docs");
}

export default function Legacy(): ReactNode {
	return <Outlet />;
}
