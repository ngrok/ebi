import type { ReactNode } from "react";

import { SearchBox } from "./search-box.tsx";

export default function Search(): ReactNode {
	return (
		<>
			<h1>Search</h1>
			<SearchBox />
		</>
	);
}
