import { Suspense, useState } from "react";
import type { ReactNode } from "react";

import { Outlet, useRouteError } from "../../../../dist/client/index.js";
import { Crumbs } from "../../app/app/crumbs.tsx";

export const handle = { crumb: (): string => "Shell" };

/** Gets the error of each page under the shell that has no boundary of its own. */
export function ErrorBoundary(): ReactNode {
	const error = useRouteError();
	return <p id="shell-error">{error instanceof Error ? error.message : "unknown"}</p>;
}

/** The app chrome, as a client layout with state. The page under it is the dynamic hole. */
export default function Shell(): ReactNode {
	const [count, setCount] = useState(0);
	return (
		<div>
			<nav>
				<a href="/endpoints">Endpoints</a> <a href="/endpoints?region=eu">EU</a>{" "}
				<a href="/live/endpoints">Live</a> <a href="/team/members">Members</a>{" "}
				<a href="/broken">Broken</a>
			</nav>
			<button
				type="button"
				id="shell-counter"
				onClick={() => {
					setCount(count + 1);
				}}
			>
				shell {count}
			</button>
			<Crumbs />
			<Suspense fallback={<p id="skeleton">Loading</p>}>
				<Outlet />
			</Suspense>
		</div>
	);
}
