---
"@ngrok/ebi": patch
---

A navigation before an island hydrates no longer loses the island's typed input. The router's contexts keep one value, and an island that hydrates after a navigation renders first with the document's first page, then with the current one. Before, React rendered the island again in the browser after a hydration mismatch (#76).

- `useSearchParams` returns a copy, so a change to it in place does not change the router's page.
- `useFetcher`'s `Form` keeps one component type, and `submit` sends to the current URL when it has no `action`.
- `<Navigate>` acts only after a render with the current page, so a guard that hydrates late cannot act on the first page.
