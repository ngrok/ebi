import type { ReactNode } from "react";

import { Crumbs } from "../../app/app/crumbs.tsx";

export default function Members(): ReactNode {
	return (
		<>
			<h1 id="members">Members</h1>
			<Crumbs />
		</>
	);
}
