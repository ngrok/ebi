---
"@ngrok/ebi": patch
---

An action that throws now renders the nearest `ErrorBoundary` with the error's status, as a loader does. Before, the page answered 200 and the raw error became `actionData`. A thrown redirect still redirects.
