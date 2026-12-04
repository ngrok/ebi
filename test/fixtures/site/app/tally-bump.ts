import { tally } from "./tally-store.ts";

/** Changes the server state with no action of the page, as another tab does. */
export function action(): Response {
	tally.count += 1;
	return Response.json({ count: tally.count });
}
