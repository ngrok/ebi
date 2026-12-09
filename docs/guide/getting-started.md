# Getting started

## Start from a template

```sh
pnpm create ebi my-site                  # prerendered pages and a form
pnpm create ebi my-app --template app    # client routes with TanStack Query, and a server form
```

Each template uses mantle, ngrok's design system, serves with `@ngrok/app-server`, and has an `AGENTS.md` and a `.mcp.json` for agents. Then run `pnpm install` and `pnpm run dev`. The rest of this page builds the same app by hand.

## Install

ebi needs Node.js 26 LTS and Vite 8, and an app that is ESM only. Its `package.json` has:

```json
{
	"type": "module",
	"engines": { "node": "^26.15.0" }
}
```

Write each config file as ESM, such as `vite.config.ts`. Do not use `.cjs` or `.cts` files, `require`, `module.exports`, `__dirname`, or `__filename`. Use `import` and `import.meta.dirname`.

```sh
pnpm add -E @ngrok/ebi @ngrok/app-server @vitejs/plugin-rsc react react-dom vite
pnpm add -E @tanstack/react-query # only for client routes with queries
```

## Configure Vite

```ts
// vite.config.ts
import { appServer } from "@ngrok/app-server/vite";
import { ebiAdapter } from "@ngrok/ebi/app-server/vite";
import { ebi } from "@ngrok/ebi/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [ebi({ routes: "./app/routes.ts" }), appServer({ framework: ebiAdapter() })],
});
```

`ebi()` adds plugin-rsc, so do not add it again. `outDir` is `build` unless you set it.

## Declare the routes

`app/routes.ts` is the route table. Each entry is a `layout` or a `route`.

```ts
// app/routes.ts
import { layout, route } from "@ngrok/ebi";

export default [
	layout("root", { server: () => import("./root") }, [
		route("home", "/", { server: () => import("./home"), prerender: true }),
	]),
];
```

## Write the root layout and the first page

The root layout renders the whole document. `Outlet` is where the child route goes.

```tsx
// app/root.tsx
import { Outlet } from "@ngrok/ebi/client";

export function meta() {
	return [{ title: "My app" }];
}

export default function Root() {
	return (
		<html lang="en">
			<head>
				<meta charSet="utf-8" />
			</head>
			<body>
				<Outlet />
			</body>
		</html>
	);
}
```

```tsx
// app/home.tsx
export default function Home() {
	return <h1>Hello from ebi</h1>;
}
```

`home` is a server route. Its code stays on the server, and the browser gets only the HTML and the RSC payload.

## Run it

```sh
pnpm exec app-server start   # development: Vite inside @ngrok/app-server
pnpm exec vite build         # production build into build/
```

To add the next page, run `pnpm exec ebi add route about /about`. It adds the route to `routes.ts` and writes `app/about.tsx`.

## Next

- [Routing](./routing.md): server routes, client routes, and layouts.
- [Mantle](./mantle.md): ngrok's design system in the root layout.
- [Deployment](./deployment.md): serve the build.
