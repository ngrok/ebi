import type { ReactNode } from "react";

import { VoidWidget } from "./rethrow-widget.tsx";

/** A page whose widget throws `undefined` while it renders. */
export default function VoidThrow(): ReactNode {
	return <VoidWidget />;
}
