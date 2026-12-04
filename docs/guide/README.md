# ebi guide

ebi is a React framework on Vite for sites and apps. It is built on `@vitejs/plugin-rsc` and served by `@ngrok/app-server`. These pages tell you how to build an app with it. Read them in order the first time.

1. [Getting started](./getting-started.md): install, the two config files, and the first page.
2. [Routing](./routing.md): `routes.ts`, layouts, server and client routes, links, and prerendering.
3. [Data and TanStack Query](./data-and-queries.md): loaders, route queries, streamed hydration, and dynamic holes.
4. [Actions and forms](./actions-and-forms.md): forms that work with no JavaScript, validation, and redirects.
5. [Mantle](./mantle.md): ngrok's design system, its theme, and its Vite plugins.
6. [MDX](./mdx.md): `.mdx` routes and imports as server components, the components map, and frontmatter.
7. [Deployment](./deployment.md): the build output, app-server on Node.js, and Vercel.
8. [Migrating from React Router 8](./migrating-from-react-router.md): what maps one to one, and what changes.
9. [For agents](./agents.md): the CLI, the MCP server, the error catalog, and the skill.

ebi is `0.x`. A minor release can change the API. Each page shows the API of the current `main`.
