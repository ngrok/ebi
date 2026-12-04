import type { ReactNode } from "react";

import { data, redirect } from "../../../../dist/server/index.js";
import { TallyGate } from "./tally-gate.tsx";
import { TallyTools } from "./tally-tools.tsx";
import { tally } from "./tally-store.ts";

/**
 * Adds one. Each field asks for another answer: `fail` a 422 that changes nothing, `next` a redirect, `done` a redirect to a fragment,
 * `raw` a bare 204, `headers` a 201 with a header and a cookie, `theme` a cookie for the layout, and
 * `download` a redirect to a download.
 */
export function action({ formData }: { formData: FormData }): unknown {
	if (formData.has("fail")) {
		return data({ error: "Invalid" }, { status: 422 });
	}
	tally.count += 1;
	if (formData.has("done")) {
		return redirect("/tally#done", 303);
	}
	if (formData.has("download")) {
		return redirect("/tally-file", 303);
	}
	if (formData.has("next")) {
		return redirect("/tally?next", 303);
	}
	if (formData.has("raw")) {
		return new Response(null, { status: 204 });
	}
	if (formData.has("headers")) {
		return data(
			{ added: tally.count },
			{ status: 201, headers: { "x-tally": "action", "set-cookie": "tally-who=action; Path=/" } },
		);
	}
	if (formData.has("theme")) {
		return data({ added: tally.count }, { headers: { "set-cookie": "tally-theme=dark; Path=/" } });
	}
	return { added: tally.count };
}

export function loader(): { count: number } {
	return { count: tally.count };
}

/** One form that posts a field to the page's action. */
function Post({ id, name }: { id: string; name?: string }): ReactNode {
	return (
		<form method="post">
			{name == null ? null : <input type="hidden" name={name} value="1" />}
			<button type="submit" id={id}>
				{id}
			</button>
		</form>
	);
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
			<TallyGate count={loaderData.count} />
			<Post id="tally-add" />
			<Post id="tally-fail" name="fail" />
			<Post id="tally-next" name="next" />
			<Post id="tally-dark" name="theme" />
			<Post id="tally-download" name="download" />
			{actionData == null ? null : <p id="tally-action">{JSON.stringify(actionData)}</p>}
			<TallyTools />
		</>
	);
}
