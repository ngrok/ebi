# Agent guide

This is an [ebi](https://github.com/ngrok/ebi) app on [mantle](https://mantle.ngrok.com), ngrok's design system. ebi is a React Server Components framework on Vite.

## Commands

```sh
pnpm run dev         # the dev server
pnpm run build       # the production build into build/
pnpm run start       # serve the build with @ngrok/app-server
pnpm run typecheck   # tsc
pnpm exec ebi routes --json   # the route table
pnpm exec ebi explain <code>  # the cause and the fix of an EBI_ error code
```

`.mcp.json` connects two MCP servers: `ebi` (routes, match, explain, errors, add_route, build) and `mantle` (components and their docs). The ebi guide for agents is `node_modules/@ngrok/ebi/llms.txt` when installed, and mantle's is `node_modules/@ngrok/mantle/dist/llms.txt`.

## Rules

- Keep the app ESM only on Node.js 26 LTS: `"type": "module"`, `engines.node` `^26.15.0`, and no `require`, `module.exports`, `__dirname`, `__filename`, or `.cjs` file.
- `app/routes.ts` is the one source of URLs. Read `ebi routes --json` before you edit it, and add a page with `ebi add route <id> <path>`.
- Choose a server route for content and forms, and a client route for interactive pages with TanStack Query.
- Write links as plain `<a href>`. The router prefetches on hover and focus.
- Use mantle components before you write your own. In a server component, import Phosphor icons from `@phosphor-icons/react/dist/ssr`. In a client component, import each icon from its own path, such as `@phosphor-icons/react/Globe`, not from `@phosphor-icons/react`: the package root makes the first dev start about 13 s slower.
- After a change, run `pnpm run build` and fix each `EBI_` code that it prints.
