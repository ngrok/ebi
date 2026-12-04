import type { ReactNode } from "react";

import { data } from "../../../../dist/server/index.js";
import { TallyTools } from "./tally-tools.tsx";
import { tally } from "./tally-store.ts";

/** Adds one. With `fail`, answers a 422 and changes nothing, as a form with an invalid field. */
export function action({ formData }: { formData: FormData }): unknown {
	if (formData.has("fail")) {
		return data({ error: "Invalid" }, { status: 422 });
	}
	tally.count += 1;
	return { added: tally.count };
}

export function loader(): { count: number } {
	return { count: tally.count };
}

export default function TallyPage({
	loaderData,
	actionData,
}: {
	loaderData: ReturnType<typeof loader>;
	actionData?: { added?: number; error?: string };
}): ReactNode {
	return (
		<>
			<p id="tally-page">Page {loaderData.count}</p>
			<form method="post">
				<button type="submit" id="tally-add">
					Add
				</button>
			</form>
			<form method="post">
				<input type="hidden" name="fail" value="1" />
				<button type="submit" id="tally-fail">
					Fail
				</button>
			</form>
			{actionData == null ? null : <p id="tally-action">{JSON.stringify(actionData)}</p>}
			<TallyTools />
		</>
	);
}
