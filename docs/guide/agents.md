# For agents

ebi is built for an agent to use with no guess. Each framework error has a stable code and a fix, the route table is JSON, and each command has a `--json` form.

## The CLI

Run each command from the app root. Each reads `app/routes.ts`, or `--routes <file>`.

| Command                                                    | Prints                                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `ebi routes [--json]`                                      | Each route: id, path, kind, params, parent, `prerender`, and `prefetch`.                                                       |
| `ebi match <url> [--json]`                                 | The segments that render a URL, with their cache keys and params.                                                              |
| `ebi add route <id> <path> [--client] [--parent <layout>]` | Adds a route to `routes.ts` and writes its module. A server route is the default. The id is a plain name, such as `docs-page`. |
| `ebi explain <code> [--json]`                              | The cause and the fix of an error code.                                                                                        |
| `ebi errors [--json]`                                      | The whole error catalog.                                                                                                       |
| `ebi mcp`                                                  | Serves the commands as MCP tools on stdio.                                                                                     |

## The MCP server

`ebi mcp` serves the tools `routes`, `match`, `explain`, `errors`, `add_route`, and `build`. `build` runs `vite build`, and returns each `EBI_` code in the output with its fix, the gzip size of the client JavaScript, and the end of the log.

```sh
claude mcp add --scope project ebi -- npx @ngrok/ebi mcp   # Claude Code
amp mcp add --workspace ebi -- npx @ngrok/ebi mcp          # Amp
```

Other clients take `{ "command": "npx", "args": ["@ngrok/ebi", "mcp"] }`, in the app's workspace settings. Name the scoped package: `npx ebi` outside the app finds an unrelated package.

A failed build, an unknown code, and a bad argument come back as tool errors (`isError`). Route modules and Vite plugins that log write to stderr, so the protocol stream stays clean.

## llms.txt and the skill

The package ships two files for agents. Both match the installed version.

- `node_modules/@ngrok/ebi/dist/llms.txt`: this guide and the error catalog in one file. The build writes it, so it never drifts from the docs.
- `node_modules/@ngrok/ebi/skills/ebi/SKILL.md`: an agent skill. It tells an agent which source to read, the rules on this page, and the workflow. Copy it into your agent's skills directory, such as `.claude/skills/ebi/` or `.agents/skills/ebi/`.

## Errors

Each framework error is an `EbiError`. Its message starts with the code, such as `EBI_ROUTE_NO_MODULE`, and ends with `Fix:`. The CLI prints the code alone on the first line of stderr. A code never changes its meaning, so search for it, or run `ebi explain <code>`.

## Rules for an agent that edits an ebi app

- Keep the app ESM only on Node.js 26 LTS: `"type": "module"`, `engines.node` `^26.15.0`, and no `require`, `module.exports`, `__dirname`, `__filename`, or `.cjs` file.
- Read `ebi routes --json` before you edit `routes.ts`. Use `ebi add route` to add a page.
- Choose a server route for content and forms, and a client route for interactive pages with queries. See [Routing](./routing.md#server-routes-and-client-routes).
- Write links as plain `<a href>`. Do not add a prefetch listener: the router prefetches on intent.
- Declare a client route's first queries in `prefetch`, so the server streams them into the first load.
- After a change, run `vite build` (or the MCP `build` tool) and fix each `EBI_` code that it prints.
