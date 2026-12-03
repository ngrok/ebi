---
"@ngrok/ebi": minor
---

Send `Cache-Control: private, no-store` on each navigation payload and action answer, and on a `Response` from an action or a redirect from a loader that sets no cache header. A 405 sends `no-store`. Before, a navigation payload had `private, max-age=30`, so the browser could show a page from before a logout. `request()` now throws `EBI_REQUEST_AT_BUILD` in a prerender, and the build fails, so no page puts one visitor's data into a static file. The build fails also when the app catches the error. `no-store` does not clear the router's memory cache: after a logout, do a full document load. The README gets an "Auth and caches" section. An enhanced action's redirect keeps its `Set-Cookie` headers.
