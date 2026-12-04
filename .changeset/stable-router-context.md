---
"@ngrok/ebi": patch
---

A navigation before an island hydrates no longer loses the island's typed input (#76). An island that hydrates after a navigation renders first with the document's first page, so it matches its HTML, then moves to the current page in a transition. Before, React found a hydration mismatch and rendered the island again in the browser.

- `useNavigation` reads its own store. A submit, or a click that waits for the server, sets it at once, and it changes to `idle` when the next page is on screen. Before, a submit could show `idle` while its POST was in flight. A component that reads `useNavigation()` and renders a Suspense boundary that has not hydrated renders that boundary again in the browser; read it in a sibling or a child of the boundary.
- `useSearchParams` returns a copy, and `useParams` returns frozen params, so a change in place does not change the router's page. The search params setter and `useFetcher`'s `submit` and `Form` resolve their target against the page that the component shows.
- `useFetcher`'s `Form` keeps one component type across navigations, so its inputs keep their values.
- `<Navigate>` navigates once, after a render with the current page, so a guard that hydrates late does not act on the first page.
- A click on a link stops that link's intent prefetch, so a slow page loads one time.
