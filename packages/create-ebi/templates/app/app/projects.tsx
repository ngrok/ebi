import { Link } from "@ngrok/ebi/client";
import { Anchor } from "@ngrok/mantle/anchor";
import { Table } from "@ngrok/mantle/table";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { projectQueries } from "./queries.ts";

/** A client route. `prefetch` in `routes.ts` starts its query before the page mounts. */
export default function Projects(): ReactNode {
	const { data } = useSuspenseQuery(projectQueries.list());
	return (
		<>
			<h1 className="text-3xl font-medium">Projects</h1>
			<Table.Root>
				<Table.Element>
					<Table.Head>
						<Table.Row>
							<Table.Header>Name</Table.Header>
							<Table.Header>Region</Table.Header>
							<Table.Header>Endpoints</Table.Header>
						</Table.Row>
					</Table.Head>
					<Table.Body>
						{data.map((project) => (
							<Table.Row key={project.id}>
								<Table.Cell>
									<Anchor asChild>
										<Link to="/projects/:projectId" params={{ projectId: project.id }}>
											{project.name}
										</Link>
									</Anchor>
								</Table.Cell>
								<Table.Cell>{project.region}</Table.Cell>
								<Table.Cell>{project.endpoints}</Table.Cell>
							</Table.Row>
						))}
					</Table.Body>
				</Table.Element>
			</Table.Root>
		</>
	);
}
