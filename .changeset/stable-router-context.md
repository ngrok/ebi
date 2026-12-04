---
"@ngrok/ebi": patch
---

A navigation before an island hydrates no longer loses the island's typed input (#76). An island that hydrates after a navigation renders first with the document's first page, so it matches its HTML, then with the current page. Before, React found a hydration mismatch and rendered the island again in the browser.

- `useNavigation` reads its own store, and the router changes the navigation state in a transition. A cold click's loading state no longer renders an island again in the browser.
- `useSearchParams` returns a copy, so a change to it in place does not change the router's page. Its setter and `useFetcher`'s `submit` go to the page that the component shows.
- `useFetcher`'s `Form` keeps one component type across navigations, so its inputs keep their values.
- `<Navigate>` acts only after a render with the current page, so a guard that hydrates late does not act on the first page.
- A click on a link stops that link's intent prefetch, so a slow page loads one time.
