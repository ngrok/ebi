import type { ReactNode } from "react";

/** A page with no Suspense boundary above it. */
export default function Bare(): ReactNode {
	return <strong id="ready">ready</strong>;
}
