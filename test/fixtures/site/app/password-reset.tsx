import type { ReactNode } from "react";

/** Whether the request had the cookie that `Path=/password` scopes, as the dashboard's reset flow sets. */
export function loader({ request }: { request: Request }): { scoped: boolean } {
	return { scoped: request.headers.get("cookie")?.includes("reset=1") === true };
}

export default function PasswordReset({
	loaderData,
}: {
	loaderData: ReturnType<typeof loader>;
}): ReactNode {
	return <h1 id="reset">{loaderData.scoped ? "scoped cookie" : "no cookie"}</h1>;
}
