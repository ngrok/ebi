import { Suspense } from "react";
import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { dynamic, nonce, request } from "../../../../dist/server/index.js";

/** `?plan` and `?big` give a request other tags than the build's. JSON does not hold a `bigint`. */
export function meta({ url }: { url: URL }): MetaDescriptor[] {
	return [
		{ name: "plan", content: url.searchParams.get("plan") ?? "all" },
		{ name: "rank", content: url.searchParams.has("big") ? 2n : 1 },
	];
}

/** The dynamic hole: it reads the request, so the build leaves its fallback in the static shell. */
async function Region(): Promise<ReactNode> {
	await dynamic();
	// Why a delay: a check that the shell streams first must not depend on how the bytes go in chunks.
	const delay = Math.min(Number(request().headers.get("x-hole-delay") ?? 0), 2000);
	await new Promise((resolve) => {
		setTimeout(resolve, delay);
	});
	return (
		<>
			<p id="region">Prices for {request().headers.get("x-region") ?? "everywhere"}</p>
			{/* Why: a link to a fragment that only the hole renders must scroll once the hole fills. */}
			<p id="region-end" style={{ marginTop: 3000 }}>
				End of prices
			</p>
		</>
	);
}

export default function Pricing(): ReactNode {
	return (
		<>
			<h1>Pricing</h1>
			{/* The CSP checks: a script the page trusts with `nonce()` runs, and one from raw HTML does not. */}
			<script nonce={nonce()} id="trusted">
				{"window.trustedRan = true;"}
			</script>
			<div
				// oxlint-disable-next-line react/no-danger -- the fixture stands in for raw CMS HTML that holds a script.
				dangerouslySetInnerHTML={{
					// Why a nonce: raw HTML can guess a fixed placeholder, so the build must not use one.
					__html: '<script id="raw" nonce="ebi-nonce">window.rawRan = true;</script>',
				}}
			/>
			{/* Why large: React reveals a large boundary with a script, and the shell must not need one. */}
			<Suspense fallback={<p>Loading plans</p>}>
				<article id="plans">{"Plans. ".repeat(3000)}</article>
			</Suspense>
			<Suspense fallback={<p id="region">Loading prices</p>}>
				<Region />
			</Suspense>
		</>
	);
}
