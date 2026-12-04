import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { useOutletContext } from "../../../../dist/client/index.js";
import { useRouteLoaderData } from "../../../../dist/compat/react-router.js";
import { shapeQuery } from "./queries.ts";

/** Shows each value that the page gets from its layout and from the server's queries. */
export default function Probe(): ReactNode {
	const { data } = useSuspenseQuery(shapeQuery);
	const items = useOutletContext<Iterable<string>>();
	return (
		<>
			<b id="shape">{String(data)}</b>
			<b id="items">{[...items].join(",") || "empty"}</b>
			<b id="loader-data">{String(useRouteLoaderData("frame"))}</b>
		</>
	);
}
