"use client";
import type { ReactNode } from "react";

import { useOutletContext } from "../../../../dist/client/index.js";

export default function CtxInnerPage(): ReactNode {
	return <p id="inner-context">{String(useOutletContext())}</p>;
}
