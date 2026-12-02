import type { ReactNode } from "react";

import { notFound } from "../../../../dist/server/index.js";

export function loader(): never {
	notFound();
}

export default function Missing(): ReactNode {
	return <h1>Never</h1>;
}
