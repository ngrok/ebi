---
"@ngrok/ebi": patch
---

On an error page, the routes' `headers` now stop at the route whose `ErrorBoundary` renders the error, as in React Router. That route gets the failing route's `errorHeaders`. Before, a child that its parent's boundary replaced could still set the document's headers, and the parent did not see the child's error headers.
