import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";

/**
 * One link that is the canonical link and a stylesheet. It stays in this layout, and a page's own
 * canonical link replaces it. Why a data URL: the browser must not ask the server for the sheet.
 */
export function meta(): MetaDescriptor[] {
	return [{ tagName: "link", rel: "canonical stylesheet", href: "data:text/css," }];
}

export default function Sheet(): ReactNode {
	return <Outlet />;
}
