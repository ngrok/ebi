import type { ReactNode } from "react";

import { Where } from "./where.tsx";

/** A client page that reads the query that its `prefetch` declares. */
export default function Deferred(): ReactNode {
	return <Where />;
}
