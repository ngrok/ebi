import type { ReactNode } from "react";

export async function loader({ request }: { request: Request }): Promise<{ agent: string }> {
	return { agent: request.headers.get("user-agent") ?? "unknown" };
}

export default function Usage({ loaderData }: { loaderData: { agent: string } }): ReactNode {
	return (
		<>
			<h1 id="usage">Usage</h1>
			<p>Rendered on the server for {loaderData.agent.length > 0 ? "you" : "nobody"}</p>
		</>
	);
}
