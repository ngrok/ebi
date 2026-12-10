import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";

/** A page in the index with no image preview: `none` here is a value, not the `none` rule. */
export function meta(): MetaDescriptor[] {
	return [{ title: "Preview" }, { name: "robots", content: "index, max-image-preview:none" }];
}

export function headers(): HeadersInit {
	return { "x-robots-tag": "otherbot: noindex, nofollow" };
}

export default function Preview(): ReactNode {
	return <h1>Preview</h1>;
}
