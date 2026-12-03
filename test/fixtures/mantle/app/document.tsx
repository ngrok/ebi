"use client";

import { useInitialHtmlThemeProps } from "@ngrok/mantle/theme";
import type { ReactNode } from "react";

/**
 * The `<html>` element with the theme props of the request's cookie. Why a client component:
 * `@ngrok/mantle` 0.100.4 has only the hook `useInitialHtmlThemeProps`, which a server component
 * cannot call. Its next release has `getInitialHtmlThemeProps`, a plain function, and the server
 * layout then renders `<html>` itself.
 */
export function Document({
	ssrCookie,
	children,
}: {
	ssrCookie: string | undefined;
	children: ReactNode;
}): ReactNode {
	return (
		<html
			lang="en"
			{...useInitialHtmlThemeProps({ className: "h-full", ssrCookie })}
			suppressHydrationWarning
		>
			{children}
		</html>
	);
}
