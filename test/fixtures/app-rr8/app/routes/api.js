import { serve } from "../../../app/app/data.ts";

export async function loader({ request }) {
	const body = await serve(new URL(request.url).pathname);
	return body === undefined ? new Response("Not Found", { status: 404 }) : Response.json(body);
}
