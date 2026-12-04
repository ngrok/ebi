import type { ReactNode } from "react";

import { Counter } from "./counter.tsx";

/** A server component in the map: MDX renders each `h1` with it. */
function Heading({ children }: { children?: ReactNode }): ReactNode {
	return <h1 className="mdx-heading">{children}</h1>;
}

export default { h1: Heading, Counter };
