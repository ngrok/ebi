import { tally } from "./tally-store.ts";

/** The server state and the count of the layout loader's runs, which a page does not show. `?fail` answers a 404. */
export function loader({ request }: { request: Request }): Response {
	if (new URL(request.url).searchParams.has("fail")) {
		return Response.json({ error: "No tally" }, { status: 404 });
	}
	return Response.json(tally);
}

/** Changes the server state with no action of the page, as another tab does. */
export function action(): Response {
	tally.count += 1;
	return Response.json({ count: tally.count });
}
