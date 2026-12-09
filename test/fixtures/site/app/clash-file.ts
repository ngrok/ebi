/** A prerendered resource at the file of the `/clash` page: the page's file must win. */
export function loader(): Response {
	return new Response("RESOURCE-BODY");
}
