import { Outlet } from "@ngrok/ebi/client";
import { nonce } from "@ngrok/ebi/server";
import { Main } from "@ngrok/mantle/main";
import { SkipToMainLink } from "@ngrok/mantle/skip-to-main-link";
import {
	extractThemeCookie,
	getInitialHtmlThemeProps,
	PreventWrongThemeFlashScript,
	ThemeProvider,
} from "@ngrok/mantle/theme";
import { ThemeSwitcher } from "@ngrok/mantle/theme-switcher";
import { Toaster } from "@ngrok/mantle/toast";
import { TooltipProvider } from "@ngrok/mantle/tooltip";
import { Suspense } from "react";
import type { ReactNode } from "react";

import "./app.css";

/** Only the theme cookie goes to the browser, never the whole header with its session cookies. */
export function loader({ request }: { request: Request }): { ssrCookie: string | undefined } {
	return { ssrCookie: extractThemeCookie(request.headers.get("cookie")) };
}

/** Why `meta`: a page replaces this title with its own. */
export function meta() {
	return [{ title: "ebi app" }];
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
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<link rel="icon" href="data:," />
				<PreventWrongThemeFlashScript nonce={nonce()} />
			</head>
			<body className="bg-base text-body h-full">
				<ThemeProvider ssrCookie={ssrCookie}>
					<TooltipProvider>
						<Toaster />
						<SkipToMainLink />
						<header className="border-b border-gray-200">
							<div className="mx-auto flex max-w-3xl items-center gap-4 p-4 text-sm font-medium">
								<nav className="flex flex-1 gap-4">
									<a href="/">Projects</a>
									<a href="/settings">Settings</a>
								</nav>
								<ThemeSwitcher />
							</div>
						</header>
						<Main className="mx-auto max-w-3xl space-y-4 p-4">
							{/* Why: a client route suspends on its first query, and the fallback shows while it loads. */}
							<Suspense fallback={<p>Loading</p>}>
								<Outlet />
							</Suspense>
						</Main>
					</TooltipProvider>
				</ThemeProvider>
			</body>
		</html>
	);
}
