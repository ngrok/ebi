import { connection } from "next/server";
import Link from "next/link";
import { Suspense } from "react";

import { serve } from "../../../app/app/data.ts";

async function List() {
	// Why `connection()`: the list is per-request data, as in the other variants.
	await connection();
	const endpoints = await serve("/api/endpoints");
	return (
		<>
			<h1>Endpoints</h1>
			<ul>
				{endpoints.map((endpoint) => (
					<li key={endpoint.id}>
						<Link href={`/endpoints/${endpoint.id}`}>{endpoint.url}</Link>
					</li>
				))}
			</ul>
		</>
	);
}

// Why the heading is in the hole: in the other variants it renders with the list's data, so each
// variant's LCP waits for the same data.
export default function Endpoints() {
	return (
		<Suspense fallback={<p id="skeleton">Loading</p>}>
			<List />
		</Suspense>
	);
}
