import type { ReactNode } from "react";

import { CtxFrame } from "./ctx-frame.tsx";

/** A server layout whose client frame passes a context to the page, as the dashboard's detail layouts do. */
export default function Ctx(): ReactNode {
	return <CtxFrame />;
}
