import type { ReactNode } from "react";

/** A page with a param, so a check can navigate to a path that holds a comma. */
export default function Tag({ params }: { params: { tag?: string } }): ReactNode {
	return <h1>Tag {params.tag}</h1>;
}
