/** A prerendered resource: the build writes its body to `/feed.xml` in the client build. */
export function loader(): Response {
	return new Response("<rss><channel><title>Fixture</title></channel></rss>", {
		headers: { "content-type": "application/rss+xml" },
	});
}
