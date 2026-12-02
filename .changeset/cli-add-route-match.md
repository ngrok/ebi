---
"@ngrok/ebi": patch
---

Add `ebi match <url>`, which prints the segments that render a URL, and `ebi add route <id> <path>`, which adds a route to `routes.ts` and writes its module. Add the error codes `EBI_CLI_NO_LAYOUT`, `EBI_CLI_ROUTES_PARSE`, and `EBI_CLI_MODULE_EXISTS`.
