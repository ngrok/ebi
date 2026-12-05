import type { ReactNode } from "react";

import { shapeQuery } from "./queries.ts";
import { Show } from "./show.tsx";

export default function Probe(): ReactNode {
	return <Show query={shapeQuery} />;
}
