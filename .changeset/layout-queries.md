---
"@ngrok/ebi": patch
---

The server now runs the `prefetch` of each route of a page for a document, layouts first. Before, it ran only the page's, so a layout's queries had no data in the document, and the browser sent their requests after hydration.

- The document waits for its queries at the first route that declares `prefetch`. Before, it waited at the page. Put a `Suspense` boundary above a layout that declares `prefetch`, as above a page that does.
- A prerendered page under a layout that declares `prefetch` is now a PPR shell, and each request fills the layout with the data of its queries. Before, the page was a static file, and a layout that read its query with `useSuspenseQuery` showed the data of the build.
- A document with no `Suspense` boundary above a query that misses its budget now waits for the query. Before, the server answered 500, or ended the response after a 200 for a prerendered page.
- A prerendered page with no HTML before its first hole no longer gets a PPR shell: each request renders it, and the build prints a notice. Before, the shell was empty, so a request rendered the whole document from it. Its response no longer has `x-ebi: ppr`.
