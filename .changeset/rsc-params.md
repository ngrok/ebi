---
"@ngrok/ebi": patch
---

`/_ebi/rsc` answers 400 when its `path` is on another origin, such as `https://other.example/page`, or when it is not a valid URL. Before, it rendered the page's segments, and each loader got a `url` and a `request.url` on that host. A `path` that starts with `/` is always a path on the request's origin, also when it starts with `//`. The client router now sends one `key` param for each segment it needs. Before, it joined the keys with a comma, so a page whose path held a comma never loaded on the client: the router fell back to a document load. The server still reads the old `keys` param, so a tab that loaded before a deploy does not run each loader again.
