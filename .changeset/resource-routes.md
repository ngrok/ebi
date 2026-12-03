---
"@ngrok/ebi": minor
---

Add `resource()` for resource routes: a route that answers with the `Response` of its `loader` (GET and HEAD) or `action` (every other method), as is. The router loads a resource as a document, and `prerender: true` writes its GET body to the client build.

**Breaking:** remove the `api(request)` export of `routes.ts`. Move each handler to a resource route, such as `resource("endpoints", "/api/endpoints", { server: () => import("./app/api.ts") })` with `export async function loader({ url }) { ... }` in `app/api.ts`.
