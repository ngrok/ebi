---
name: ebi
description: Build and change apps on ebi (@ngrok/ebi), ngrok's React Server Components framework on Vite. Use when a project depends on @ngrok/ebi, has an app/routes.ts with layout() and route(), or an error message starts with EBI_. Covers routes, server and client routes, loaders, actions, TanStack Query, deployment, and the error catalog.
---

# ebi

`@ngrok/ebi` is ngrok's React framework on Vite, built on `@vitejs/plugin-rsc` and served by `@ngrok/app-server`. It is `0.x`: a minor release can change the API, so your trained knowledge of ebi can be stale. Read the API of the installed version before you write code.

## Pick a source

Use the first source that you can reach.

1. **The ebi MCP server**, `ebi mcp` (stdio). Connect it with `claude mcp add --scope project ebi -- npx @ngrok/ebi mcp`, or `amp mcp add --workspace ebi -- npx @ngrok/ebi mcp`. A `create-ebi` app has it in `.mcp.json`.

   | Tool        | Use it to                                                                               |
   | ----------- | --------------------------------------------------------------------------------------- |
   | `routes`    | Read the route table: id, path, kind, params, parent, `prerender`, and `prefetch`.      |
   | `match`     | Find the segments that render a URL.                                                    |
   | `add_route` | Add a route to `routes.ts` and write its module.                                        |
   | `explain`   | Read the cause and the fix of an `EBI_` code.                                           |
   | `errors`    | Read the whole error catalog.                                                           |
   | `build`     | Run `vite build`, and get each `EBI_` code with its fix and the client JavaScript size. |

2. **The CLI**, from the app root: `ebi routes --json`, `ebi match <url> --json`, `ebi add route <id> <path> [--client] [--parent <layout>]`, `ebi explain <code>`, and `ebi errors --json`.

3. **The installed package**, with no network: `node_modules/@ngrok/ebi/dist/llms.txt` has the whole guide and the error catalog for the installed version. The type declarations, with JSDoc, are `node_modules/@ngrok/ebi/dist/<entry>/index.d.ts`.

4. **The guide**, which shows `main`: `https://github.com/ngrok/ebi/tree/main/docs/guide`. The installed package wins when the two differ.

For UI, use mantle, ngrok's design system, before you write custom components. Its MCP server is `https://mantle.ngrok.com/mcp`, and its docs are `node_modules/@ngrok/mantle/dist/llms.txt`.

## Rules

- Keep the app ESM only on Node.js 26 LTS: `"type": "module"`, `engines.node` `^26.0.0`, and no `require`, `module.exports`, `__dirname`, `__filename`, or `.cjs` file. Write config files as ESM, such as `vite.config.ts`.
- `app/routes.ts` is the one source of URLs. Read the route table before you edit it, and add a page with `add_route` or `ebi add route`.
- Choose a server route for content and forms, and a client route for interactive pages with TanStack Query. A layout is a server route or a client route, as a page is.
- Write links as plain `<a href>`, or `Link` from `@ngrok/ebi/client` for a typed link. Do not add a prefetch listener: the router prefetches on hover and focus.
- Declare a route's first queries in its `prefetch`, so the server streams them into the first load. A layout can declare `prefetch` too: the document waits for its queries at the first route that declares some. Put a `Suspense` boundary above a route that declares `prefetch`. A `prefetch` can be `async`, and the server then waits for it. Do not declare `prefetch` on a root layout unless each document can wait for it: no boundary can be above a root layout.
- A form on a server route is a plain `<form method="post">` that the route's `action` handles. It works with no JavaScript.
- Give your own inline script in a server component `nonce={nonce()}` from `@ngrok/ebi/server`.

## Workflow

1. Read the route table and the guide page for the task.
2. Make the change.
3. Run `vite build` (or the `build` tool). Fix each `EBI_` code that it prints with the fix that `explain` gives. Do not guess at a fix for a code.
4. Run the app's typecheck.
