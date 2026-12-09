import { useId } from "react";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import type { MetaDescriptor } from "../../../../dist/core/index.js";
import { GateReader } from "./gate-reader.tsx";

/**
 * `?hide` gives a request another tag than the build's. `?big` gives it a value that JSON does not
 * hold, so the browser cannot read the tag from JSON text.
 */
export function meta({ url }: { url: URL }): MetaDescriptor[] {
	return [
		{ title: "ebi layouts fixture" },
		{ name: "robots", content: url.searchParams.has("hide") ? "noindex" : "index" },
		...(url.searchParams.has("big") ? [{ name: "rank", content: 2n }] : []),
	];
}

/** Why `useId`: the id that the browser hydrates must be the id in the shell's HTML. */
export default function Root(): ReactNode {
	const id = useId();
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				{/* Why: a browser asks for `/favicon.ico` otherwise, and the 404 is a console error. */}
				<link rel="icon" href="data:," />
			</head>
			<body>
				<p id="outer-id">{id}</p>
				<GateReader />
				<Outlet />
			</body>
		</html>
	);
}
