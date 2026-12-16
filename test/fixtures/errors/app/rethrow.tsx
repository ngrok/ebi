import type { ReactNode } from "react";

import { Widget } from "./rethrow-widget.tsx";

export { WidgetBoundary as ErrorBoundary } from "./rethrow-widget.tsx";

/** A page whose boundary throws the same error as its widget. */
export default function Rethrow(): ReactNode {
	return <Widget />;
}
