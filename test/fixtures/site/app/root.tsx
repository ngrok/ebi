import type { ReactNode } from "react";

import type { MetaDescriptor } from "../../../../dist/core/index.js";

import { Outlet } from "../../../../dist/client/index.js";
import { nonce } from "../../../../dist/server/index.js";
import { ClientScript } from "./client-script.tsx";
import { NavSheet } from "./nav-sheet.tsx";

/** Why `?preview`: the tags then differ from the build's, as for a URL that a crawler must not index. */
export function meta({ url }: { url: URL }): MetaDescriptor[] {
	return [
		{ title: "ebi site fixture" },
		{ name: "description", content: "The site fixture." },
		...(url.searchParams.has("preview") ? [{ name: "robots", content: "noindex" }] : []),
	];
}

/** The font preload of each page, as RR8's dashboard sends it. A static page gets it at build time. */
export function headers(): HeadersInit {
	return { link: "</fonts/ebi.woff2>; rel=preload; as=font; crossorigin" };
}

export default function Root(): ReactNode {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
				{/* Why: it stands in for mantle's theme script, which takes `nonce()` in a root layout. */}
				<script nonce={nonce()}>{"document.documentElement.dataset.theme = 'light';"}</script>
				<ClientScript />
			</head>
			<body>
				<nav>
					<a href="/">Home</a> <a href="/about">About</a> <a href="/pricing">Pricing</a>{" "}
					<a href="/contact">Contact</a> <NavSheet />
				</nav>
				<main>
					<Outlet />
				</main>
			</body>
		</html>
	);
}
