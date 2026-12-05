import type { ReactNode } from "react";

import { data } from "../../../../dist/server/index.js";

/** A page that updates its layout's cookie, and whose `headers` drops its parent's headers. */
export function loader(): unknown {
	return data(null, { headers: { "set-cookie": "view=expanded; Path=/" } });
}

export function headers(): HeadersInit {
	return { "cache-control": "public, max-age=60", "x-page": "hdr" };
}

export default function HdrPage(): ReactNode {
	return <h1>Headers</h1>;
}
