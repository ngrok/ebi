---
"@ngrok/ebi": patch
---

Two server errors now say what went wrong.

- A POST to a page's action whose form body does not parse, such as a `multipart/form-data` body with no boundary, answers 400 with the route's `ErrorBoundary`. It answered 500 before. The action does not run, and `handleError` gets no error.
- A prerendered page with a PPR shell whose `meta` returns a title, `<meta>`, or link that React refuses, such as a `<meta>` with text as its `style`, stops the build with `EBI_META_TAG`, the route, and the keys of the tag. The build stopped before too, with React's error and no route. A tag that renders in the page, such as an `itemProp` tag, still stops the build with React's error.
