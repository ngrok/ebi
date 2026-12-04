import type { ReactNode } from "react";

import { data } from "../../../../dist/server/index.js";

export async function loader({ request }: { request: Request }): Promise<unknown> {
	const leave = new URL(request.url).searchParams.get("leave");
	if (leave != null) {
		// Why the variants: checks of the headers that a redirect keeps beside a layout's headers.
		const headers: Record<string, string> =
			{
				"": { "set-cookie": "left=usage; Path=/" },
				public: { "set-cookie": "left=usage; Path=/", "cache-control": "public, max-age=60" },
				private: { "cache-control": "private, no-store" },
				signout: { "set-cookie": "session=; Max-Age=0; Path=/" },
			}[leave] ?? {};
		// oxlint-disable-next-line typescript/only-throw-error -- a thrown redirect, as in React Router.
		throw new Response(null, { status: 302, headers: { location: "/endpoints", ...headers } });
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
