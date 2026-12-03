import { serve } from "./data.ts";

/** Answers each `/api/*` resource route from the fixture's data. */
export async function loader({ url }: { url: URL }): Promise<Response> {
	const body = await serve(url.pathname);
	return body === undefined ? new Response("Not Found", { status: 404 }) : Response.json(body);
}
