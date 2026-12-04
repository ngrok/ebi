import type { ReactNode } from "react";

// A page whose `meta` throws too, with another error, beside its layout's.
export function meta(): never {
	throw new Error("the page meta failed");
}

export default function TwicePage(): ReactNode {
	return <h1>Never</h1>;
}
