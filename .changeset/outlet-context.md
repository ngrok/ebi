---
"@ngrok/ebi": patch
---

Add `<Outlet context>`, `useOutletContext()`, and `useOutlet()` to `@ngrok/ebi/client` and `@ngrok/ebi/react-router`, in React Router's shape. A layout passes a value to its child route. A route under an `Outlet` with no `context` gets `undefined`, the root route gets `null`, and a route's error boundary gets the context of the outlet that renders the route and no child route.
