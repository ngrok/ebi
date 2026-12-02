---
"@ngrok/ebi": patch
---

Fix the Vercel deploy: write the ssr build to `build/server` and the rsc build to `build/server/rsc`. `vercel()` deploys the directory of app-server's entry, and before, that directory did not hold the rsc build, so the function failed on each request. Start the server with `node build/server/app-server.js`.
