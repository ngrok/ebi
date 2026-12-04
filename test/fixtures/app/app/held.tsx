import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { PlainNote, UrlNote } from "./held-note.tsx";

/**
 * A layout for the checks of a boundary that hydrates after a navigation. The note suspends on a
 * gate that a test holds, so its boundary stays dehydrated.
 */
export default function Held(): ReactNode {
	return (
		<div>
			<nav>
				<a href="/held/one">One</a> <a href="/held/two">Two</a>
			</nav>
			<Suspense fallback={null}>
				<PlainNote />
			</Suspense>
			<Suspense fallback={null}>
				<UrlNote />
			</Suspense>
			<Suspense fallback={<p id="held-loading">Loading</p>}>
				<Outlet />
			</Suspense>
		</div>
	);
}
