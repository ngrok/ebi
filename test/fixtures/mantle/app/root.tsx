import {
	extractThemeCookie,
	getInitialHtmlThemeProps,
	PreventWrongThemeFlashScript,
	ThemeProvider,
} from "@ngrok/mantle/theme";
import { Main } from "@ngrok/mantle/main";
import { SkipToMainLink } from "@ngrok/mantle/skip-to-main-link";
import { Toaster } from "@ngrok/mantle/toast";
import { TooltipProvider } from "@ngrok/mantle/tooltip";
import type { ReactNode } from "react";

import { Outlet } from "../../../../dist/client/index.js";
import { nonce } from "../../../../dist/server/index.js";
import "./app.css";

/**
 * Only the theme cookie goes into the loader data, never the whole header with its session
 * cookies. A prerender has no cookie, so the theme script sets the theme before first paint.
 */
export function loader({ request }: { request: Request }): { ssrCookie: string | undefined } {
	return { ssrCookie: extractThemeCookie(request.headers.get("cookie")) };
}

export default function Root({ loaderData }: { loaderData: ReturnType<typeof loader> }): ReactNode {
	const { ssrCookie } = loaderData;
	return (
		<html
			lang="en"
			{...getInitialHtmlThemeProps({ className: "h-full", ssrCookie })}
			suppressHydrationWarning
		>
			<head>
				<meta charSet="utf-8" />
				{/* Why: with no icon, Chromium requests /favicon.ico and logs its 404 as a console error. */}
				<link rel="icon" href="data:," />
				<PreventWrongThemeFlashScript nonce={nonce()} />
				<title>ebi mantle fixture</title>
			</head>
			<body className="bg-base text-body h-full">
				<ThemeProvider ssrCookie={ssrCookie}>
					<TooltipProvider>
						<Toaster />
						<SkipToMainLink />
						<nav className="flex gap-4 p-4">
							<a href="/">Home</a> <a href="/account">Account</a>
						</nav>
						<Main className="p-4">
							<Outlet />
						</Main>
					</TooltipProvider>
				</ThemeProvider>
			</body>
		</html>
	);
}
