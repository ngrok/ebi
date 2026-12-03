---
"@ngrok/ebi": patch
---

Write segment files to `<build.assetsDir>/ebi/<build ID>/` instead of `/_ebi/s/`. app-server now sends them with an immutable cache, and `vercel()` puts them on the CDN, so a prefetched navigation on Vercel calls no function. Before, a deploy could serve a segment of an earlier build for up to a day. A segment file is now an asset, so a `beforeStatic` check of app-server does not run for it: do not prerender a route that needs a session.
