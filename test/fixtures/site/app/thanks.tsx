import type { ReactNode } from "react";

/** Reads a value from the fixture's `.env.production` file, so the prerender must load it. */
export function loader(): { siteName: string | undefined } {
	return { siteName: process.env.EBI_FIXTURE_SITE_NAME };
}

export default function Thanks({
	loaderData,
}: {
	loaderData: ReturnType<typeof loader>;
}): ReactNode {
	return (
		<>
			<h1>Thanks</h1>
			<p id="site-name">{loaderData.siteName}</p>
		</>
	);
}
