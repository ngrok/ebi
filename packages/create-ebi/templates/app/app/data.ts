// Sample data in memory. Replace it with your database or API client.
export type Project = { id: string; name: string; region: string; endpoints: number };

const projects: Project[] = [
	{ id: "web", name: "Website", region: "us", endpoints: 3 },
	{ id: "api", name: "Public API", region: "eu", endpoints: 5 },
	{ id: "ops", name: "Internal tools", region: "ap", endpoints: 1 },
];

export function listProjects(): Project[] {
	return projects;
}

export function getProject(id: string): Project | undefined {
	return projects.find((project) => project.id === id);
}
