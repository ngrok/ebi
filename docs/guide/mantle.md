# Mantle

[Mantle](https://mantle.ngrok.com) is ngrok's design system. It works in ebi with no glue code: the theme, the styles, and the providers go in the root layout, and that layout stays a server component. [`test/fixtures/mantle`](../../test/fixtures/mantle) is a working app that the tests build and run.

## Install

```sh
pnpm add -E @ngrok/mantle @phosphor-icons/react
pnpm add -DE @ngrok/mantle-vite-plugins @tailwindcss/vite tailwindcss
```

## Configure Vite

```ts
// vite.config.ts
import { ebi } from "@ngrok/ebi/vite";
import { mantleThemePrunePlugin } from "@ngrok/mantle-vite-plugins";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [ebi({ routes: "./app/routes.ts" }), tailwindcss(), mantleThemePrunePlugin()],
});
```

Do not add `mantleSourcesPlugin`. It changes only the CSS that the client environment transforms. The root layout is a server component, so the rsc environment transforms its CSS, and the plugin only writes a warning. Import `source-all.css` in its place.

## Add the CSS

```css
/* app/app.css */
@import "@ngrok/mantle/mantle.css";
@import "@ngrok/mantle/source-all.css";
```

`mantle.css` imports Tailwind. Do not add `@import "tailwindcss"`.

## Write the root layout

The root layout reads the theme cookie in its loader, renders `<html>` with the theme props, and puts the providers around the page.

```tsx
// app/root.tsx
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
import { Toaster } from "@ngrok/mantle/toast";
import { TooltipProvider } from "@ngrok/mantle/tooltip";

import "./app.css";

export function loader({ request }: { request: Request }) {
	return { ssrCookie: extractThemeCookie(request.headers.get("cookie")) };
}

export function meta() {
	return [{ title: "My app" }];
}

export default function Root({ loaderData }: { loaderData: ReturnType<typeof loader> }) {
	const { ssrCookie } = loaderData;
	return (
		<html
			lang="en"
			{...getInitialHtmlThemeProps({ className: "h-full", ssrCookie })}
			suppressHydrationWarning
		>
			<head>
				<meta charSet="utf-8" />
				<PreventWrongThemeFlashScript nonce={nonce()} />
			</head>
			<body className="bg-base text-body h-full">
				<ThemeProvider ssrCookie={ssrCookie}>
					<TooltipProvider>
						<Toaster />
						<SkipToMainLink />
						<Main>
							<Outlet />
						</Main>
					</TooltipProvider>
				</ThemeProvider>
			</body>
		</html>
	);
}
```

- The loader returns only the theme cookie. Loader data goes to the browser, so never return the whole `Cookie` header with its session cookies.
- A prerendered page has no cookie. Its HTML renders the light theme, and `PreventWrongThemeFlashScript` sets the stored theme before the first paint.
- `suppressHydrationWarning` is necessary because the script can change the theme attributes on `<html>` before React hydrates.
- `Main` and `SkipToMainLink` work in a server layout. Client components below the layout, such as `Tooltip` or a component that calls `useTheme`, read the providers.
- `nonce()` gives the theme script the request's CSP nonce. With no CSP, it is `undefined`, and a prerendered page drops it, because app-server trusts a static page's scripts by their hashes.
- A root layout that is a client component, such as one ported from React Router, gives the script `useNonce()` from `@ngrok/ebi/client` in place of `nonce()`.

To pin a layout to one theme, such as a dark brand page, pass `forceTheme="dark"` to `getInitialHtmlThemeProps`, `PreventWrongThemeFlashScript`, and `ThemeProvider`. That layout reads no cookie, so its pages can stay static HTML.

### Before mantle releases `getInitialHtmlThemeProps`

`@ngrok/mantle` 0.100.4 has only the hook `useInitialHtmlThemeProps`, and a server component cannot call a hook. Until the next release, render `<html>` in a small client component, and use it in the root layout in place of `<html>`:

```tsx
// app/document.tsx
"use client";

import { useInitialHtmlThemeProps } from "@ngrok/mantle/theme";
import type { ReactNode } from "react";

export function Document({
	ssrCookie,
	children,
}: {
	ssrCookie: string | undefined;
	children: ReactNode;
}) {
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
```

## Use icons

In a server component, import Phosphor icons from the `dist/ssr` entry. The package root uses a React context, which a server component cannot read.

```tsx
// app/home.tsx
import { Button } from "@ngrok/mantle/button";
import { Globe } from "@phosphor-icons/react/dist/ssr";

export default function Home() {
	return (
		<Button type="button" appearance="filled" intent="neutral" icon={<Globe />}>
			Deploy
		</Button>
	);
}
```

A client component imports each icon from its own path, such as `@phosphor-icons/react/Globe`, and the icon context from `@phosphor-icons/react/dist/lib/context`. Mantle imports its icons the same way. Do not import from the package root in a client component: in development, Vite then bundles all 3,000 files of the package before the first page. On the mantle fixture with a cold cache, the first page took 17.5 s with the root and 4.0 s with the icon paths.

```tsx
// app/status.tsx
"use client";
import { Globe } from "@phosphor-icons/react/Globe";
import { IconContext } from "@phosphor-icons/react/dist/lib/context";
```

The `dist/lib/context` path is temporary: it is an internal file of Phosphor, not a documented entry. It goes away when ebi moves to `@ngrok/mantle-icons`.

## For agents

Mantle has its own MCP server at `https://mantle.ngrok.com/mcp` and docs for agents at `https://mantle.ngrok.com/llms.txt`. An installed copy is at `node_modules/@ngrok/mantle/dist/llms.txt`.
