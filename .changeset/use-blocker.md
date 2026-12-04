---
"@ngrok/ebi": patch
---

Add `useBlocker` to `@ngrok/ebi/client`, and make the compat `useBlocker` work. It stops a link, `navigate()`, a form submit, and back or forward away from the page, such as with an unsaved form, as in React Router: the page shows its prompt and calls `proceed()` or `reset()`. A navigation that it stops makes no request. Before, the compat `useBlocker` never blocked. `useBlocker()` with no argument still compiles and blocks nothing. A replace navigation to another page now gives its history entry a new page id, so back to a fragment entry of the page before it renders that page. `navigate("#id")` on the page on screen now moves to the fragment with no request. Back to the page on screen while the next page still loads now ends that navigation instead of loading the page again.
