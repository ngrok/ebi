import type { ReactNode } from "react";

import { AutoSave, IdleWait } from "./held-note.tsx";

/** The checks' form posts here. The check holds the response. */
export async function action(): Promise<unknown> {
	return null;
}

/** A page under the `held` layout. */
export default function HeldPage({ params }: { params: { page?: string } }): ReactNode {
	return (
		<>
			<h1 id="held-page" data-page={params.page}>
				Page {params.page}
			</h1>
			{params.page === "autosave" ? <AutoSave /> : null}
			{params.page === "idlewait" ? <IdleWait /> : null}
		</>
	);
}
