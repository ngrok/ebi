import type { ReactNode } from "react";

import { redirect } from "../../../../dist/server/index.js";

/** Reads the step from the query, as a sign-in flow reads `?step=` after a verify. */
export function loader({ url }: { url: URL }): { step: string } {
	return { step: url.searchParams.get("step") ?? "start" };
}

/** Redirects to the same path with a new query. The page must render the new step. */
export function action(): Response {
	return redirect("/steps?step=done", 303);
}

export default function Steps({
	loaderData,
}: {
	loaderData: ReturnType<typeof loader>;
}): ReactNode {
	return (
		<>
			<h1 id="step">Step: {loaderData.step}</h1>
			<form method="post">
				<button type="submit">Next</button>
			</form>
		</>
	);
}
