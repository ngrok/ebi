---
"create-ebi": patch
"@ngrok/ebi": patch
---

Add `create-ebi`, which starts a new ebi app on mantle. `pnpm create ebi my-app` copies the site template: prerendered pages and a form. `--template app` copies the app template: client routes with TanStack Query, and a server route with a form. Each app has an `AGENTS.md` and a `.mcp.json` that connects the ebi and mantle MCP servers.
