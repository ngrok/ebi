import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { HeadersArgs } from "../../../../dist/core/index.js";
import { data } from "../../../../dist/server/index.js";

/** A layout that sets a cookie in its loader and another in its `headers`. */
export function loader(): unknown {
	return data(null, { headers: { "set-cookie": "view=compact; Path=/" } });
}

export function headers({ loaderHeaders }: HeadersArgs): HeadersInit {
	const own = new Headers(loaderHeaders);
	own.append("set-cookie", "lang=en; Path=/");
	return own;
}

export default function Hdr(): ReactNode {
	return <Outlet />;
}
