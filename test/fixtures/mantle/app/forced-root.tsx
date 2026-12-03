import { PreventWrongThemeFlashScript, ThemeProvider } from "@ngrok/mantle/theme";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { nonce } from "../../../../dist/server/index.js";
import "./app.css";

/**
 * A layout pinned to the dark theme. It reads no cookie, so its pages stay static HTML files. Why
 * `suppressHydrationWarning`: the theme script writes the stored theme to `data-theme`.
 */
export default function ForcedRoot(): ReactNode {
	return (
		<html
			lang="en"
			className="h-full dark"
			data-theme="system"
			data-applied-theme="dark"
			suppressHydrationWarning
		>
			<head>
				<meta charSet="utf-8" />
				{/* Why: with no icon, Chromium requests /favicon.ico and logs its 404 as a console error. */}
				<link rel="icon" href="data:," />
				<PreventWrongThemeFlashScript forceTheme="dark" nonce={nonce()} />
				<title>ebi mantle fixture, dark</title>
			</head>
			<body className="bg-base text-body h-full">
				<ThemeProvider forceTheme="dark">
					<Outlet />
				</ThemeProvider>
			</body>
		</html>
	);
}
