let hits = 0;

/** Counts API calls, so a check can prove that an edit refetched nothing. */
export function loader(): Response {
	hits += 1;
	return Response.json({ hits });
}
