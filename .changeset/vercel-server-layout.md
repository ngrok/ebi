---
"@ngrok/ebi": minor
---

**Breaking:** the server build has a new layout, and the app-server entry moves. Start the server with `node build/server/app-server.js`, not `node build/server/ssr/app-server.js`. The rsc handler moves from `build/server/index.js` to `build/server/rsc/index.js`. Update a Dockerfile, a start script, or a host config that names the old paths.

Why: `vercel()` deploys the directory of app-server's entry. Before, that directory did not hold the rsc build, so the Vercel function failed on each request with `ERR_MODULE_NOT_FOUND`. The ssr build now goes to `build/server` and the rsc build to `build/server/rsc`, so an ebi build deploys to Vercel.
