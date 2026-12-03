/** A resource with a param, a loader for GET and HEAD, and an action for the other methods. */
export function loader({ params }: { params: { name?: string } }): Response {
	return Response.json({ name: params.name }, { status: 203, headers: { "x-echo": "loader" } });
}

/** Echoes the method and the raw body: a resource reads its body itself. */
export async function action({ request }: { request: Request }): Promise<Response> {
	if (request.method === "DELETE") {
		throw new Response(null, { status: 409, headers: { "x-echo": "thrown" } });
	}
	return Response.json({ method: request.method, body: await request.text() });
}
