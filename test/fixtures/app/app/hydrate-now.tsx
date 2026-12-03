import type { ReactNode } from "react";

let renders = 0;

/** A dynamic page that counts its server renders, so a check can tell a fresh render from an old one. */
export default function HydrateNow(): ReactNode {
	renders += 1;
	return <h1 id="hydrate-now">Render {renders}</h1>;
}
