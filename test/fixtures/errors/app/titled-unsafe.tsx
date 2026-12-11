import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { notFound } from "../../../../dist/server/index.js";

export { OwnBoundary as ErrorBoundary } from "./boundaries.tsx";

export function loader(): { name: string } {
	notFound();
}

/** Reads the loader's data with no check, as a `meta` from before `error` does. It throws on the error page. */
export function meta({ loaderData }: { loaderData: { name: string } }): MetaDescriptor[] {
	return [{ title: `Unsafe ${loaderData.name}` }];
}

export default function TitledUnsafe(): ReactNode {
	return <h1>Never</h1>;
}
