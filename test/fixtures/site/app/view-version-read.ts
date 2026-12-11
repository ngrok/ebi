/** The `view-version` cookie that the page's loader wrote. */
export function loader({ request }: { request: Request }): Response {
	const value = /(?:^|; )view-version=(?<value>\d+)/u.exec(request.headers.get("cookie") ?? "")
		?.groups?.value;
	return Response.json({ value: value ?? "none" });
}
