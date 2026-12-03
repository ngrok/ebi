import type { ReactNode } from "react";

import { levelOne } from "./deep-1.ts";

/** A client route whose module imports a chain of three chunks, as a dashboard page does. */
export default function Deep(): ReactNode {
	return <p id="deep">{levelOne()}</p>;
}
