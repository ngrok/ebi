import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { Note } from "./note.tsx";

/**
 * A layout for the instant navigation checks. The note hydrates in its own boundary, so a test can
 * hold its module. The page boundary shows `Loading` when a page suspends.
 */
export default function Hydrate(): ReactNode {
	return (
		<div>
			<nav>
				<a href="/hydrate/one">One</a> <a href="/hydrate/two">Two</a>{" "}
				<a href="/hydrate/lazy">Lazy</a> <a href="/hydrate/now">Now</a>
			</nav>
			<Suspense fallback={null}>
				<Note />
			</Suspense>
			<Suspense fallback={<p id="hydrate-loading">Loading</p>}>
				<Outlet />
			</Suspense>
		</div>
	);
}
