import type { ReactNode } from "react";

import { DraftForm } from "./draft-form.tsx";

export default function Draft(): ReactNode {
	return (
		<>
			<h1>Draft</h1>
			<DraftForm />
			{/* Why: a submit that leaves the page is a navigation, so the blocker stops it too. */}
			<form method="post" action="/contact">
				<input name="email" aria-label="Email" />
				<button type="submit" id="draft-submit">
					Subscribe
				</button>
			</form>
			{/* Why no action: the form posts to the page on screen, also with a fragment in the URL. */}
			<form method="post">
				<button type="submit" id="self-submit">
					Save
				</button>
			</form>
		</>
	);
}
