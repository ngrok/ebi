import type { ReactNode } from "react";

import { notFound } from "../../../../dist/server/index.js";

/** A `dynamic` layout that refuses the visitor when it renders, which its loader must do. */
export default function Refuser(): ReactNode {
	throw notFound();
}
