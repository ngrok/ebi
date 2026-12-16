import type { ReactNode } from "react";

/** A page with a param after a static part that a request spells with escapes. */
export default function Dish({ params }: { params: { dish?: string } }): ReactNode {
	return <h1>Dish {params.dish}</h1>;
}
