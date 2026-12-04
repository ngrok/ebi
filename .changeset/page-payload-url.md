---
"@ngrok/ebi": minor
---

A client navigation now loads a page's data at the page's own path with `/_ebi` at the end, such as `/password/reset/_ebi?_ebi_key=…`, in place of `/_ebi/rsc?path=…`. A cookie with a `Path` above the page, such as `Path=/password`, now reaches the request. The CDN never serves a page's HTML for it, because the path differs; a prerendered segment is still a static file under the assets directory.

Breaking:

- `/_ebi/rsc` is removed, with no compat. A tab that loaded before the deploy falls back to a document load. Middleware that checks `/_ebi/rsc` must check the page's path, which now covers the payload with a prefix test.
- A route path with the segment `_ebi` fails the build with `EBI_ROUTE_RESERVED`.
- A file in the client build named `_ebi` or `_ebi.html`, or under a directory `_ebi`, such as one from `public/`, fails the build with `EBI_PUBLIC_RESERVED`.
- A page URL with the search param `_ebi_key` answers 400 with `EBI_SEARCH_RESERVED`. A client navigation to it loads the document.
- app-server's `isDataRequest` for ebi now matches a path that ends in `/_ebi`.
