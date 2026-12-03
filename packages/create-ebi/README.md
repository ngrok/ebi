# create-ebi

Start an [ebi](https://github.com/ngrok/ebi) app on [mantle](https://mantle.ngrok.com), ngrok's design system.

```sh
pnpm create ebi my-site                  # site: prerendered pages and a form
pnpm create ebi my-app --template app    # app: client routes with TanStack Query, and a server form
```

There are no prompts, so an agent can run it too. The new app needs Node.js 26 and is ESM only. It has:

- Vite with `ebi()`, `@ngrok/app-server`, Tailwind v4, and mantle's theme plugin
- a server root layout with mantle's theme, providers, and skip link
- `pnpm run dev`, `build`, `start` (`node build/server/app-server.js`), and `typecheck`
- `AGENTS.md`, and a `.mcp.json` that connects the ebi and mantle MCP servers

See the [ebi guide](https://github.com/ngrok/ebi/tree/main/docs/guide) for the rest.
