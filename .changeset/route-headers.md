---
"@ngrok/ebi": minor
---

Add a `headers` export to server routes and layouts, as in React Router. It gets `{ loaderHeaders, parentHeaders, actionHeaders, errorHeaders }` and returns the headers of the page's document. The deepest route that exports it wins, and each `Set-Cookie` of the request still goes out. A PPR page and a dynamic page run it on each request. A static prerendered page runs it once at build time, and on `@ngrok/app-server` the build writes the result to `.app-server.json`, so the server and the Vercel output serve the file with those headers. Add the `HeadersArgs` type.

Breaking: a new build error, `EBI_PRERENDER_SET_COOKIE`. A prerendered page whose routes' `headers` return `Set-Cookie` at build time now stops the build, because each visitor gets the same file. Set the cookie in a loader or an action of a route that is not prerendered, or remove `prerender: true` from the page.
