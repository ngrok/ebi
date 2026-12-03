---
"@ngrok/ebi": minor
---

**Breaking:** the server build has a new layout, and the app-server entry moves. Start the server with `node build/server/app-server.js`, not `node build/server/ssr/app-server.js`. The rsc handler moves from `build/server/index.js` to `build/server/rsc/index.js`. Update a Dockerfile, a start script, or a host config that names the old paths.

Why: `vercel()` deploys the directory of app-server's entry. Before, that directory did not hold the rsc build, so the Vercel function failed on each request with `ERR_MODULE_NOT_FOUND`. The ssr build now goes to `build/server` and the rsc build to `build/server/rsc`, so an ebi build deploys to Vercel.

The rsc build now bundles each package, as app-server does for the ssr build, unless the app sets `environments.rsc.resolve.noExternal` or `external: true`. Before, a package that only a server route imported stayed external and was missing from the function. A package that reads a file next to its own module must stay external: list it in `environments.rsc.resolve.external`. ebi adds it to the ssr list too, so app-server copies it into the server build. A Vite plugin that sets the rsc list must set the ssr list too. `build.assetsDir: "rsc"` now throws `EBI_ASSETS_DIR`, because the rsc build would replace the ssr chunks there. With the rsc build inside the ssr build, plugin-rsc moves it to `node_modules/.vite-rsc-temp` while the ssr build runs, so `node_modules` and the build output must be on one filesystem.
