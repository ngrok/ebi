---
"@ngrok/ebi": patch
---

Add view transitions, as in React Router. `<Link viewTransition>`, `<NavLink viewTransition>`, and `navigate(to, { viewTransition: true })` show the next page in a view transition of the document. `useViewTransitionState(href)`, from `@ngrok/ebi/client` and the React Router compat entry, returns `true` while a view transition from or to that path runs. With no `document.startViewTransition`, or when the visitor prefers reduced motion, the page shows with no animation. The compat `Link` used to ignore `viewTransition`.
