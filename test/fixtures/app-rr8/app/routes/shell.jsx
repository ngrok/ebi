import { Link, Outlet } from "react-router";

export default function Shell() {
	return (
		<div>
			<nav>
				<Link to="/endpoints" prefetch="intent">
					Endpoints
				</Link>{" "}
				<Link to="/usage" prefetch="intent">
					Usage
				</Link>
			</nav>
			<Outlet />
		</div>
	);
}
