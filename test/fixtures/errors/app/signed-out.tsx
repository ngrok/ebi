import type { ReactNode } from "react";

import { data } from "../../../../dist/server/index.js";

/**
 * A loader that answers 401 in the two ways an app can: a thrown `Response` renders the boundary,
 * and a returned `data()` renders the page with its status.
 */
export function loader({ url }: { url: URL }): ReturnType<typeof data> {
	if (url.searchParams.get("mode") === "throw") {
		// oxlint-disable-next-line typescript/only-throw-error -- a loader throws a `Response` for its status.
		throw new Response("sign in", { status: 401 });
	}
	return data({ who: "nobody" }, { status: 401 });
}

export default function SignedOut({ loaderData }: { loaderData: { who: string } }): ReactNode {
	return <h1 id="signed-out">Signed out as {loaderData.who}</h1>;
}
