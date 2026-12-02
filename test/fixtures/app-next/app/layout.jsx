import Link from "next/link";

export const metadata = { title: "next app fixture" };

export default function Root({ children }) {
	return (
		<html lang="en">
			<body>
				<div>
					<nav>
						<Link href="/endpoints">Endpoints</Link> <Link href="/usage">Usage</Link>
					</nav>
					{children}
				</div>
			</body>
		</html>
	);
}
