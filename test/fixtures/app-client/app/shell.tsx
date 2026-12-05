import { Suspense, useState } from "react";
import type { ReactNode } from "react";

import { Outlet, useOutlet, useRevalidator, useRouteError } from "../../../../dist/client/index.js";
import { useMatches } from "../../../../dist/compat/react-router.js";
import { Crumbs } from "../../app/app/crumbs.tsx";
// Why: a client layout's styles must reach the document with its HTML, before its module runs.
import "./shell.css";

export const handle = { crumb: (): string => "Shell" };

/**
 * Gets the error of each page under the shell that has no boundary of its own. Its counter shows
 * that it hydrates, and its retry renders the page again at the same URL.
 */
export function ErrorBoundary(): ReactNode {
	const error = useRouteError();
	const outlet = useOutlet();
	const matches = useMatches();
	const { revalidate } = useRevalidator();
	const [count, setCount] = useState(0);
	return (
		<>
			<p id="shell-error">{error instanceof Error ? error.message : "unknown"}</p>
			<p id="shell-error-outlet">{outlet == null ? "no child route" : "a child route"}</p>
			{/* Why: a fallback can read the matches, and one of them can be a route whose module failed to load. */}
			<p id="shell-error-matches">{matches.length}</p>
			<button
				type="button"
				id="shell-error-counter"
				onClick={() => {
					setCount(count + 1);
				}}
			>
				error {count}
			</button>
			<button
				type="button"
				id="shell-error-retry"
				onClick={() => {
					Reflect.set(globalThis, "brokenFixed", true);
					void revalidate();
				}}
			>
				Retry
			</button>
		</>
	);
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
