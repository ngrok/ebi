import type { ReactNode } from "react";

/** A page whose route opts out of intent prefetch, so its loader runs only on the click. */
export function loader(): { at: string } {
	return { at: "quiet" };
}

export default function Quiet({
	loaderData,
}: {
	loaderData: ReturnType<typeof loader>;
}): ReactNode {
	return <h1 id="quiet">Quiet {loaderData.at}</h1>;
}
