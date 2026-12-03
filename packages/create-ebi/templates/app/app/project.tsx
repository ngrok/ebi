import { useParams } from "@ngrok/ebi/client";
import { Anchor } from "@ngrok/mantle/anchor";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { projectQueries } from "./queries.ts";

export default function Project(): ReactNode {
	const { projectId } = useParams<"/projects/:projectId">();
	const { data } = useSuspenseQuery(projectQueries.detail(projectId));
	if (data == null) {
		return (
			<>
				<h1 className="text-3xl font-medium">No project "{projectId}"</h1>
				<Anchor href="/">All projects</Anchor>
			</>
		);
	}
	return (
		<>
			<h1 className="text-3xl font-medium">{data.name}</h1>
			<p>
				{data.endpoints} endpoints in the {data.region} region.
			</p>
			<Anchor href="/">All projects</Anchor>
		</>
	);
}
