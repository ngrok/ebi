import type { ReactNode } from "react";

import { data } from "../../../../dist/server/index.js";

export async function loader({ request }: { request: Request }): Promise<unknown> {
	if (new URL(request.url).searchParams.has("leave")) {
		// oxlint-disable-next-line typescript/only-throw-error -- a thrown redirect, as in React Router.
		throw new Response(null, {
			status: 302,
			headers: { location: "/endpoints", "set-cookie": "left=usage; Path=/" },
		});
	}
	return data(
		{ agent: request.headers.get("user-agent") ?? "unknown" },
		{ headers: { "Set-Cookie": "seen=usage; Path=/" } },
	);
}

export default function Usage({ loaderData }: { loaderData: { agent: string } }): ReactNode {
	return (
		<>
			<h1 id="usage">Usage</h1>
			<p>Rendered on the server for {loaderData.agent.length > 0 ? "you" : "nobody"}</p>
		</>
	);
}
