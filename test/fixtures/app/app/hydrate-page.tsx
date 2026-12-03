import type { ReactNode } from "react";

/** A static page under the `hydrate` layout. */
export default function HydratePage({ params }: { params: { page?: string } }): ReactNode {
	return <h1 id="hydrate-page">Page {params.page}</h1>;
}
