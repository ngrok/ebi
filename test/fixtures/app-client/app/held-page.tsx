import type { ReactNode } from "react";

import { hold } from "./held.ts";

await hold();

export default function HeldPage(): ReactNode {
	return <p id="held-page">held</p>;
}
