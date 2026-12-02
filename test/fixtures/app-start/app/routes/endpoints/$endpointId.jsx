import { createFileRoute } from "@tanstack/react-router";

import { getEndpoint } from "../../data.js";

export const Route = createFileRoute("/endpoints/$endpointId")({
	loader: ({ params }) => getEndpoint({ data: params.endpointId }),
	component: Endpoint,
});

function Endpoint() {
	const endpoint = Route.useLoaderData();
	return (
		<>
			<h1 id="endpoint">{endpoint.url}</h1>
			<p>Region {endpoint.region}</p>
		</>
	);
}
