import type { ReactNode } from "react";

import { plainQuery } from "./queries.ts";
import { Show } from "./show.tsx";

export default function Plain(): ReactNode {
	return <Show query={plainQuery} />;
}
