import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";

export const Route = createRootRoute({
	head: () => ({ meta: [{ charSet: "utf-8" }, { title: "start app fixture" }] }),
	component: Root,
});

function Root() {
	return (
		<html lang="en">
			<head>
				<HeadContent />
			</head>
			<body>
				<div>
					<nav>
						<Link to="/endpoints">Endpoints</Link> <Link to="/usage">Usage</Link>
					</nav>
					<Outlet />
				</div>
				<Scripts />
			</body>
		</html>
	);
}
