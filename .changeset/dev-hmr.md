---
"@ngrok/ebi": patch
---

The dev server now updates the page in place after each save, and the page keeps its client state and its TanStack Query cache. An edit to a server component or a loader fetches the page's server segments again. An edit to a client component uses React Fast Refresh. An edit to the routes file swaps the route table. Before, an edit to a server component did not show until a reload, and an edit to a client component reloaded the page. The `ebi` Vite plugin now includes `@vitejs/plugin-react`, so do not add it to your Vite config again.
