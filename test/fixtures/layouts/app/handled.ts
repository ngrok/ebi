import { handled } from "./tracker.ts";

/** Answers with each error that the routes file's `handleError` got. */
export function loader(): Response {
	return Response.json(handled);
}
