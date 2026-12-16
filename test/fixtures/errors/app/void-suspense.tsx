import { Suspense } from "react";
import type { ReactNode } from "react";

import { VoidWidget } from "./rethrow-widget.tsx";

/** A page whose widget throws `undefined` under a `Suspense` boundary, not in the shell. */
export default function VoidSuspense(): ReactNode {
	return (
		<Suspense fallback={<p>Loading</p>}>
			<VoidWidget />
		</Suspense>
	);
}
