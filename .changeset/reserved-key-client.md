---
"@ngrok/ebi": patch
---

A link to a page URL with the reserved `_ebi_key` search param now loads the document, for each page. The server answers such a document with a 400 (`EBI_SEARCH_RESERVED`), but the router made that check only before a request to the server. So a client route, and a prerendered page with a static file for each segment, rendered on a click and got the 400 on a reload. A path that ends in `/_ebi` loads the document in the same cases.
