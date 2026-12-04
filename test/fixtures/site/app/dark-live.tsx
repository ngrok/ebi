import type { ReactNode } from "react";

import { request } from "../../../../dist/server/index.js";

/** A dark page that reads the request, so it renders for each request with a nonce. */
export default function DarkLive(): ReactNode {
	return <h1>Dark live {request().method}</h1>;
}
