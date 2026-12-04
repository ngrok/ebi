---
"@ngrok/ebi": patch
---

`/_ebi/rsc` answers 400 when its `path` is on another origin, such as `https://other.example/page` or `//other.example/page`. Before, it rendered the page's segments, and each loader got a `url` and a `request.url` on that host. The client router now sends one `key` param for each segment it needs. Before, it joined the keys with a comma, so a page whose path held a comma never loaded on the client: the router fell back to a document load.
