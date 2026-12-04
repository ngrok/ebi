import type { ReactNode } from "react";

import Intro from "./intro.mdx";

// Why a dynamic page: the `.mdx` import renders on each request too, not only at build time.
export default function Home(): ReactNode {
	return <Intro />;
}
