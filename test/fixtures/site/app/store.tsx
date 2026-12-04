import type { ReactNode } from "react";

import { StoredTheme } from "./stored-theme.tsx";

export default function Store(): ReactNode {
	return (
		<>
			<h1>Store</h1>
			<StoredTheme />
		</>
	);
}
