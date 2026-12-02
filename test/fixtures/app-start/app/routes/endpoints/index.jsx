import { createFileRoute, Link } from "@tanstack/react-router";

import { getEndpoints } from "../../data.js";

export const Route = createFileRoute("/endpoints/")({
	loader: () => getEndpoints(),
	component: Endpoints,
});

function Endpoints() {
	const endpoints = Route.useLoaderData();
	return (
		<>
			<h1>Endpoints</h1>
			<ul>
				{endpoints.map((endpoint) => (
					<li key={endpoint.id}>
						<Link to="/endpoints/$endpointId" params={{ endpointId: endpoint.id }}>
							{endpoint.url}
						</Link>
					</li>
				))}
			</ul>
		</>
	);
}
