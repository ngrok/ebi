import { headers } from "next/headers";
import { Suspense } from "react";

async function Agent() {
	const agent = (await headers()).get("user-agent") ?? "";
	return <p>Rendered on the server for {agent.length > 0 ? "you" : "nobody"}</p>;
}

export default function Usage() {
	return (
		<>
			<h1 id="usage">Usage</h1>
			<Suspense>
				<Agent />
			</Suspense>
		</>
	);
}
