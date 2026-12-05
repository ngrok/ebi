import type { ReactNode } from "react";
import { preload } from "react-dom";

/** A server component in the data of a query. Its preload must reach the HTML of the document. */
export function Hint(): ReactNode {
	preload("/photo.png", { as: "image" });
	return <i>photo</i>;
}
