import type { ReactNode } from "react";

import { redirect } from "../../../../dist/server/index.js";

export function loader(): Response {
	return redirect("/docs");
}

export default function Old(): ReactNode {
	return <h1>Never</h1>;
}
