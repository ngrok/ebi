import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** Why: a PPR page with a `dynamic` layout gets its routes' `headers` too. */
export function headers(): Record<string, string> {
	return { "x-gated": "1" };
}

export function meta(): MetaDescriptor[] {
	return [{ title: "Gated" }];
}

/** A static page under the gate: its loader runs once, at build. */
export function loader(): { built: string } {
	return { built: "at build" };
}

export default function Gated({ loaderData }: { loaderData: { built: string } }): ReactNode {
	return <h1 id="gated">Gated {loaderData.built}</h1>;
}
