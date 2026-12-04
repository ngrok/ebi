---
"@ngrok/ebi": patch
---

The production server now loads the SSR module and each route's `server` module one time. Before, each request called `import()` for them again, and Node resolved each specifier again. This cuts the server CPU of a request by about 3%.
