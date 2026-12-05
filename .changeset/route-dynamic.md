---
"@ngrok/ebi": minor
---

Add `dynamic: true` to `route()` and `layout()`. On a PPR page, a `dynamic` segment renders as a hole: the shell holds its `HydrateFallback`, and the request streams in its loader and component. The shell now goes out before any loader runs, so its first byte no longer waits for the slowest layout loader, such as a session fetch. This works for server, client, and compat routes.

Breaking: on a PPR page with a `dynamic` segment, the loaders and `meta` of the other segments run once, at build, and no longer for each request. Their output is in the shell for every visitor. Put per-request data in a `dynamic` segment. A redirect from a `dynamic` loader after the shell went out reaches the browser in the stream (with no JS, a `<meta http-equiv="refresh">`), and a `dynamic` loader that sets headers or a status throws `EBI_DYNAMIC_HEADERS`.
