import { connection } from "next/server";
import { Suspense } from "react";

import { serve } from "../../../../app/app/data.ts";

async function Detail({ params }) {
	await connection();
	const { endpointId } = await params;
	const endpoint = await serve(`/api/endpoints/${endpointId}`);
	return (
		<>
			<h1 id="endpoint">{endpoint.url}</h1>
			<p>Region {endpoint.region}</p>
		</>
	);
}

export default function Endpoint({ params }) {
	return (
		<Suspense fallback={<p id="skeleton">Loading</p>}>
			<Detail params={params} />
		</Suspense>
	);
}
