---
"@ngrok/ebi": patch
---

A client navigation that a loader redirects now pushes the target, as in React Router. Before, it replaced the current history entry, so back skipped the page that the visitor came from. A replace that redirects stays a replace, and a redirect on back or forward adds no entry.
