import { createFileRoute } from "@tanstack/react-router";

import { getAgent } from "../data.js";

export const Route = createFileRoute("/usage")({
	loader: () => getAgent(),
	component: Usage,
});

function Usage() {
	const agent = Route.useLoaderData();
	return (
		<>
			<h1 id="usage">Usage</h1>
			<p>Rendered on the server for {agent.length > 0 ? "you" : "nobody"}</p>
		</>
	);
}
