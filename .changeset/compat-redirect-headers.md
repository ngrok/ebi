---
"@ngrok/ebi": patch
---

`redirect` and `redirectDocument` from the `react-router` compat module now keep the headers and `statusText` of their `init`, as React Router's do. Before, `redirect("/account", { headers: { "Set-Cookie": cookie } })` sent the redirect with no cookie, so a login or a logout that an app shares with React Router did not change the session. A document redirect keeps every header. A redirect to the client router, from a navigation or an enhanced action, keeps only its `Set-Cookie` headers. A response that sets a cookie now always gets `Cache-Control: private, no-store`. Before, a layout's public `Cache-Control` could reach a redirect that set a cookie. The server now waits for each loader before it sends a redirect, so a slow layout's cookie is not lost, and it adds each loader's `data()` headers in route order. A layout's `Content-Type` no longer replaces the type of a page or a navigation payload.
