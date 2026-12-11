---
"@ngrok/ebi": minor
---

A router or fetcher submit whose action throws now answers with the error's status, such as 403 or 500, as a document POST and React Router do. Before, it answered 200 and put the status only in the page's error, so a log or a monitor counted a failed submit as a success.

The router now tells a 401 from ebi apart from another 401 by its `content-type`. A 401 with ebi's payload type renders: an action's own 401 shows its boundary. Any other 401, such as one from auth middleware, still loads the document.

**Breaking:** a loader that returns `data(value, { status: 401 })` now renders its page on a client navigation, as it does on a document load and in React Router. Before, the router loaded the document. If your app relied on that document load, such as to send the visitor to the login page, throw `redirect("/login")` instead (a redirect to another origin loads the document), or answer the 401 from middleware such as app-server's `beforeStatic`. An action that returns `data(value, { status: 401 })` now gives `actionData` (or `fetcher.data`) with no document load, too. For a full document load on the same origin, throw `redirectDocument("/login")` from `@ngrok/ebi/react-router`; `redirect()` to the same origin keeps the document. A layout that fails after a successful action keeps the action's status. A 401 keeps the action's `WWW-Authenticate` header. A thrown `Response` with status 401 does not load the document: it renders the route's `ErrorBoundary`, before and after this change, as in React Router.
