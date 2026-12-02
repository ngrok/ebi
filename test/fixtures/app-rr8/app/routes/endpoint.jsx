import { serve } from "../../../app/app/data.ts";

export async function loader({ params }) {
	return serve(`/api/endpoints/${params.endpointId}`);
}

export default function Endpoint({ loaderData }) {
	return (
		<>
			<h1 id="endpoint">{loaderData.url}</h1>
			<p>Region {loaderData.region}</p>
		</>
	);
}
