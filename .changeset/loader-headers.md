---
"@ngrok/ebi": patch
---

Add `data(value, init)` to `@ngrok/ebi/server`. A loader or an action returns it to set a status or response headers, such as a rotated session cookie. The page gets `value` as its loader data. The headers go on the document, on a resumed PPR shell, and on a navigation payload. Each `Set-Cookie` of each loader goes out, and a response that sets a cookie gets `Cache-Control: private, no-store`. `data` from the `react-router` compat module is now the same function; before, it dropped the headers.

A prerendered route's loader that sets headers at build time now stops the build with `EBI_PRERENDER_HEADERS`.
