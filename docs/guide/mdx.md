# MDX

A `.mdx` file in ebi is a server component. Its text and its server components render on the server, and the browser loads no JavaScript for them. Only a `"use client"` component in the file loads code. [`test/fixtures/mdx`](../../test/fixtures/mdx) is a working app that the tests build and run.

## Install

```sh
pnpm add -DE @mdx-js/rollup
```

## Configure Vite

Put `mdx()` beside `ebi()` in `plugins`:

```ts
// vite.config.ts
import { ebi } from "@ngrok/ebi/vite";
import { mdx } from "@ngrok/ebi/mdx";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		ebi({ routes: "./app/routes.ts" }),
		mdx({ components: "./app/mdx-components.tsx", remarkPlugins: [], rehypePlugins: [] }),
	],
});
```

| Option          | What it does                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| `components`    | The path of a module whose default export maps MDX element names to components. Relative to the Vite root. |
| `remarkPlugins` | remark plugins. They run after the frontmatter plugins that `mdx()` adds.                                  |
| `rehypePlugins` | rehype plugins, such as a code highlighter. They run at build time or on the server.                       |

`mdx()` compiles files that end in `.mdx`. It does not compile `.md` files.

## Map elements to components

```tsx
// app/mdx-components.tsx
import type { ReactNode } from "react";

import { Callout } from "./callout.tsx";

function Heading({ children }: { children?: ReactNode }): ReactNode {
	return <h1 className="text-3xl font-medium">{children}</h1>;
}

export default { h1: Heading, Callout };
```

The map is a server module. Each MDX file gets it, so a file can use `<Callout />` with no import. A component that needs the browser, such as one with state or an event handler, needs `"use client"` at the top of its own file. That component hydrates, and the rest of the page stays on the server.

`mdx()` gives MDX the map directly, with no React context. In the rsc build, an import of `@mdx-js/react` gets a stub: `MDXProvider` renders its children, and `useMDXComponents` returns the map. A layout from an older MDX setup that keeps `MDXProvider` still renders.

## Use a `.mdx` file as a route

```ts
// app/routes.ts
route("release-notes", "/release-notes", {
	server: () => import("./release-notes.mdx"),
	prerender: true,
}),
```

The YAML frontmatter is the module's `frontmatter` export. An `export` in the file can read it, so the route's `meta` comes from the frontmatter:

```mdx
---
title: Release notes
summary: What changed this week
---

export function meta() {
	return [{ title: frontmatter.title }, { name: "description", content: frontmatter.summary }];
}

# {frontmatter.title}

This text renders on the server.
```

You can also import a `.mdx` file into a server component: `import Intro from "./intro.mdx"`, then render `<Intro />`.

## Types

TypeScript needs a declaration for `.mdx` imports. Install `@types/mdx`, or add this file:

```ts
// app/mdx.d.ts
declare module "*.mdx" {
	import type { ComponentType } from "react";

	export const frontmatter: Record<string, unknown>;
	const Content: ComponentType;
	export default Content;
}
```
