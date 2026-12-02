export function loader({ request }) {
	return { agent: request.headers.get("user-agent") ?? "unknown" };
}

export default function Usage({ loaderData }) {
	return (
		<>
			<h1 id="usage">Usage</h1>
			<p>Rendered on the server for {loaderData.agent.length > 0 ? "you" : "nobody"}</p>
		</>
	);
}
