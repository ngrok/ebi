---
"@ngrok/ebi": patch
---

An action that throws now renders the nearest `ErrorBoundary` with the error's status, as a loader does, on a document `POST`, on a client submit, and from `useFetcher`. Before, the page answered 200 and the raw error became `actionData`. A thrown error `Response` keeps its headers, such as `Set-Cookie` and `Retry-After`, on the error page, and the page's queries do not run. A thrown `Response` under 400, such as a 205, goes out as it is. A thrown redirect still redirects. An action's `Response` with a `Location` that is not a redirect, such as a 201, now goes out as it is on a client submit. Before, the router followed it as a redirect.
