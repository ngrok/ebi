---
"@ngrok/ebi": patch
---

A request to a resource route's `action` (any method but GET and HEAD) whose `Origin` header is not the app's origin or a host in `allowedActionOrigins` now gets a 403 with `EBI_ACTION_ORIGIN`, as a page action does. A request with no `Origin`, such as a webhook from a server, still reaches the action, which checks its own auth.
