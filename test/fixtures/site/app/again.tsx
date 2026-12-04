// A page whose loader redirects to its own URL once, while the `again` cookie is set.
import type { ReactNode } from "react";

export async function loader({ request }: { request: Request }): Promise<Response | null> {
	if (request.headers.get("cookie")?.includes("again=1") !== true) {
		return null;
	}
	return new Response(null, {
		status: 302,
		headers: { location: "/again", "set-cookie": "again=; Max-Age=0; Path=/" },
	});
}

export default function Again(): ReactNode {
	return <h1>Again</h1>;
}
