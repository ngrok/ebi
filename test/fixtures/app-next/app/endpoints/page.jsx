import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";

import { serve } from "../../../app/app/data.ts";

async function List() {
	// Why `connection()`: the list is per-request data, as in the other variants.
	await connection();
	const endpoints = await serve("/api/endpoints");
	return (
		<ul>
			{endpoints.map((endpoint) => (
				<li key={endpoint.id}>
					<Link href={`/endpoints/${endpoint.id}`}>{endpoint.url}</Link>
				</li>
			))}
		</ul>
	);
}

export default function Endpoints() {
	return (
		<>
			<h1>Endpoints</h1>
			<Suspense fallback={<p id="skeleton">Loading</p>}>
				<List />
			</Suspense>
		</>
	);
}
