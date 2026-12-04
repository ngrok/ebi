import { Suspense } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import {
	ArmedGuard,
	ClientBoundary,
	Controls,
	DataNote,
	FormNote,
	Guard,
	NavBoundary,
	NavSibling,
	NestedNote,
	Panel,
	PlainNote,
	QueryNote,
	SaveForm,
	UrlNote,
} from "./held-note.tsx";

/**
 * A layout for the checks of an island that hydrates after a navigation (#76). A check holds an
 * island's gate, so its Suspense boundary stays dehydrated while the visitor navigates.
 */
export default function Held(): ReactNode {
	return (
		<div>
			<nav>
				<a href="/held/one">One</a> <a href="/held/two">Two</a> <a href="/late">Late</a>{" "}
				<a href="/held/autosave">Autosave</a> <a href="/held/idlewait">Idle wait</a>
			</nav>
			<Controls />
			<Panel />
			<NavBoundary />
			<NavSibling />
			<SaveForm />
			<Suspense fallback={null}>
				<NestedNote />
			</Suspense>
			<Suspense fallback={null}>
				<PlainNote />
			</Suspense>
			<Suspense fallback={null}>
				<UrlNote />
			</Suspense>
			<ClientBoundary />
			<Suspense fallback={null}>
				<QueryNote />
			</Suspense>
			<Suspense fallback={null}>
				<FormNote />
			</Suspense>
			<Suspense fallback={null}>
				<Guard />
			</Suspense>
			<Suspense fallback={null}>
				<ArmedGuard />
			</Suspense>
			<Suspense fallback={null}>
				<DataNote />
			</Suspense>
			<Suspense fallback={<p id="held-loading">Loading</p>}>
				<Outlet />
			</Suspense>
		</div>
	);
}
