---
"@ngrok/ebi": patch
---

`/_ebi/rsc` answers 400 when its `path` is on another origin, such as `https://other.example/page` or `//other.example/page`, when it holds a user name, or when it is not a valid URL. Before, it rendered the page's segments, and each loader got a `url` and a `request.url` on that host. The client router now sends one `key` param for each segment it needs. Before, it joined the keys with a comma, so a server segment whose path held a comma never loaded on the client: the router fell back to a document load. The server still reads the old `keys` param, so a tab that loaded before a deploy does not run each loader again.
