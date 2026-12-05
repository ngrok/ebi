/** A download that an action redirects to: the browser saves it, and the page stays. */
export function loader(): Response {
	return new Response("tally", {
		headers: {
			"content-type": "text/plain",
			"content-disposition": 'attachment; filename="tally.txt"',
		},
	});
}
