---
"@ngrok/ebi": patch
---

Add `mdx()` from `@ngrok/ebi/mdx`, a Vite plugin to put beside `ebi()`. A `.mdx` route or import is a server component, so its content loads no client JavaScript. The `components` option names a module whose default export maps MDX element names to components; a `"use client"` component in the map hydrates. The YAML frontmatter is the module's `frontmatter` export, which `meta` can read. In the rsc build, `@mdx-js/react` is a stub, so a kept `MDXProvider` renders its children. `@mdx-js/rollup` is an optional peer dependency.
