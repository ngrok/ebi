import type { ReactNode } from "react";

/** A page under the `held` layout. */
export default function HeldPage({ params }: { params: { page?: string } }): ReactNode {
	return (
		<h1 id="held-page" data-page={params.page}>
			Page {params.page}
		</h1>
	);
}
