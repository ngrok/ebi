export { CtxBoundary as ErrorBoundary } from "./ctx-boundary.tsx";

/** A server route whose loader fails, so its boundary renders. */
export function loader(): never {
	throw new Error("ctx loader failed");
}

export default function CtxFail(): null {
	return null;
}
