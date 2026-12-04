import type { ReactNode } from "react";

/** A splat route, so a check can read the splat param of a navigation payload. */
export default function Files({ params }: { params: { "*"?: string } }): ReactNode {
	return <h1 id="files">files {params["*"]}</h1>;
}
