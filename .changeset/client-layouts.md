---
"@ngrok/ebi": minor
---

A layout can now be a client route: `layout("shell", { client: () => import("./shell.tsx") }, [...])`. Before, the route table stopped with `EBI_LAYOUT_CLIENT`. An app whose layouts and pages are all client routes now builds, and it has no server component.

Breaking: the error code `EBI_LAYOUT_CLIENT` is gone, so it is no longer an `ErrorCode`, and `ebi explain EBI_LAYOUT_CLIENT` does not know it. Remove the code from your own lists of codes.

- A client layout renders on the server for the document, and it keeps its state while a navigation stays under it.
- Its `ErrorBoundary` renders the error of a page under it that has no boundary, in a document and after a navigation.
- Its `handle` shows in `useMatches()`, on the server and in the browser.
- A client layout has no `meta`, as a client page has none. Render a `<title>` in its component.
- The modules of a client layout and of the client routes under it now load together. Before, a page's module loaded after its layout's.
- The fallback of a client route's `ErrorBoundary` has no child route, and a revalidation at the same URL renders the route again in its place, as for a server route's boundary. Before, only a new URL did.

A client page's `params` prop is now a frozen object in each case, as `useParams()` returns. Before, it was frozen only after a navigation to a path with no params.
