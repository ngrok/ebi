import { tally } from "./tally-store.ts";

/** The server state and the count of the layout loader's runs, which a page does not show. */
export function loader(): Response {
	return Response.json(tally);
}

/** Changes the server state with no action of the page, as another tab does. */
export function action(): Response {
	tally.count += 1;
	return Response.json({ count: tally.count });
}
