---
"@ngrok/ebi": patch
---

A built app on `@ngrok/app-server` now loads its server entry one time, when the server starts. Before, the entry ran an `import()` for each request, which went through Node's module loader each time. A document of the `app` fixture uses about 24 µs less CPU (3.5%).
