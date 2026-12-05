---
"@ngrok/ebi": minor
---

Add `dynamic: true` to `route()` and `layout()`. On a PPR page, a `dynamic` segment renders as a hole: the shell holds its `HydrateFallback`, and the request streams in its loader and component. The shell now goes out before any loader runs, so its first byte no longer waits for the slowest layout loader, such as a session fetch. A `dynamic` route needs a server module with its loader (`EBI_DYNAMIC_CLIENT_ROUTE` otherwise); the pages under it can be server, client, or compat routes. A request whose other segments differ from the build's, such as by a param or a checked query, renders the whole page as before.

Breaking: on a PPR page with a `dynamic` segment, the loaders and `meta` of the other segments run once, at build, and no longer for each request. Their output is in the shell for every visitor. Put per-request data in a `dynamic` segment. A redirect from a `dynamic` loader after the shell went out reaches the browser in the stream (with no JS, a `<meta http-equiv="refresh">`), and a `notFound()` or another error renders in the hole with the 200 that the shell sent. A `dynamic` loader that sets headers or a status, or redirects with a cookie, gets `EBI_DYNAMIC_HEADERS`, on a document load and on a navigation.
