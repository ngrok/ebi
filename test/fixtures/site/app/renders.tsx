// A page that counts its renders in this server process, so a check can tell that one document
// request renders it one time.
import type { ReactNode } from "react";

let renders = 0;

export default function Renders(): ReactNode {
	renders += 1;
	return <p id="renders">{renders}</p>;
}
