---
"@ngrok/ebi": patch
---

Add `ebi mcp`, an MCP server on stdio. Its tools are `routes`, `match`, `explain`, `errors`, `add_route`, and `build`. `build` runs `vite build` and returns each `EBI_` error code in the output with its fix, and the gzip size of the client JavaScript.
