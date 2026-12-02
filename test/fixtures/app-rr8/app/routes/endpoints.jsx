import { Link } from "react-router";
import { serve } from "../../../app/app/data.ts";

export async function loader() {
	return serve("/api/endpoints");
}

export default function Endpoints({ loaderData }) {
	return (
		<>
			<h1>Endpoints</h1>
			<ul>
				{loaderData.map((endpoint) => (
					<li key={endpoint.id}>
						<Link to={`/endpoints/${endpoint.id}`} prefetch="intent">
							{endpoint.url}
						</Link>
					</li>
				))}
			</ul>
		</>
	);
}
