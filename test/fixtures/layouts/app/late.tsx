import type { ReactNode } from "react";

import { slowQuery } from "./queries.ts";
import { Show } from "./show.tsx";

export default function Late(): ReactNode {
	return <Show query={slowQuery} />;
}
