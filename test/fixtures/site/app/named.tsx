import type { ReactNode } from "react";

/** A page whose route id is `constructor`, the name of an `Object.prototype` member. */
export default function Named(): ReactNode {
	return <h1 id="named">Named</h1>;
}
