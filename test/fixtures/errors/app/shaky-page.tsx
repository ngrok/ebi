import type { ReactNode } from "react";

export { OwnBoundary as ErrorBoundary } from "./boundaries.tsx";

export default function ShakyPage(): ReactNode {
	return <h1 id="shaky-page">Shaky page</h1>;
}
