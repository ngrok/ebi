---
"@ngrok/ebi": minor
---

A page now has one `<title>`, of the deepest route that sets one, and the head drops the tags of the page before it after a navigation. Before, a layout's title won on a document load, and the titles of earlier pages stayed in the head.

`meta` tags now merge by key, without case: the title, a `<meta>` by its `name`, `property`, or `httpEquiv`, and the canonical link. A layout and a page that both set `og:image` now keep only the page's images. The deepest route that sets a key wins. Before, the head kept the tag of each route, so a layout and a page that both set `description` gave two. A page that a route error replaces keeps only the error page's tags. A JSON-LD entry and an `itemProp` still render in the page.
