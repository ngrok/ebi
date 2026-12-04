import { Suspense, useId } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** `null` at build time. `?undef` and `?data` give a request another value than the build's. */
export function loader({ url }: { url: URL }): string | null | undefined {
	if (url.searchParams.has("undef")) {
		return undefined;
	}
	return url.searchParams.has("data") ? "real" : null;
}

/** `?edition` and `?big` give a request other tags than the build's. JSON does not hold a `bigint`. */
export function meta({ url }: { url: URL }): MetaDescriptor[] {
	return [
		{ name: "rank", content: url.searchParams.has("big") ? 2n : 1 },
		{ "script:ld+json": { edition: url.searchParams.get("edition") ?? "standard" } },
	];
}

/**
 * Why a second `useId`: a render of this layout alone gives it the id of the root. Why an iterator
 * as the context: one render uses it up, so each request needs its own.
 */
export default function Frame(): ReactNode {
	const id = useId();
	return (
		<>
			<p id="inner-id">{id}</p>
			<Suspense fallback={<p>Loading</p>}>
				<Outlet context={["pear"].values()} />
			</Suspense>
		</>
	);
}
