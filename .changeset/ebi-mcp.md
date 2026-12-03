---
"@ngrok/ebi": patch
---

Add `ebi mcp`, an MCP server on stdio. Its tools are `routes`, `match`, `explain`, `errors`, `add_route`, and `build`. `build` runs `vite build` and returns each `EBI_` error code in the output with its fix, and the gzip size of the client JavaScript.

`ebi add route` now refuses an id that is not a plain name (letters, digits, `-`, `_`, and inner `.`), or a path with no leading `/`, with `EBI_CLI_INVALID_ROUTE`, and quotes a param such as `:item-id` in the module it writes. `ebi match` keys a page with a `search` schema by its query, as the router does.
