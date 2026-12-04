---
"@ngrok/ebi": minor
---

A document with no PPR shell now streams. The server sends the page up to its first `Suspense` fallback at once, then each boundary when it settles. Before, each such document waited for its slowest boundary: on the site fixture, a page with a boundary of 1 s sent its first byte after 1,008 ms. Now it takes 5 ms.

A document `POST` (a form with no JavaScript) and a crawler (`isbot`) still wait for the whole page, so they get each boundary in the HTML. A component that throws in a streamed boundary after the first byte no longer changes the status of the response. The browser renders the route's `ErrorBoundary` in place of the boundary.
