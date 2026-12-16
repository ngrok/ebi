---
"@ngrok/ebi": patch
---

A link to a page URL with the reserved `_ebi_key` search param, or to a path that ends in `/_ebi`, now loads the document, for each page. The router handles such a URL as a URL with no route: the browser loads it, with its fragment, and a hover prefetches nothing. Before, the router made that check only before a request to the server. So a client route rendered on a click, and the server answered its reload with a 400 (`EBI_SEARCH_RESERVED`).

A host that sends a prerendered page's static file for its path, such as app-server's static stage or a CDN, still answers such a URL with the page. The click now gets that answer too.
