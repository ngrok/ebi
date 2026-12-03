"use client";

import { useInitialHtmlThemeProps } from "@ngrok/mantle/theme";
import type { ReactNode } from "react";

/**
 * The `<html>` element with the theme of the request's cookie. Why a client component: mantle
 * 0.100.4 has only the hook `useInitialHtmlThemeProps`, and a server component cannot call a hook.
 * When mantle releases `getInitialHtmlThemeProps`, call it in `root.tsx` and delete this file.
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
