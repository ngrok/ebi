---
"@ngrok/ebi": patch
---

Compile the route table once with the new `compileRoutes`. The server and the client router match each URL with it: a static path is one `Map` lookup, and a path with params tries only the patterns that can match it. On a table of 200 pages, a match takes about 0.5% of its old time for a static path and 1% for a path with params. The first route in definition order still wins. A query after a second `?` now stays in the segment key of a page with a `search` schema, as the URL standard reads it. A path with a bad escape no longer throws when a static part of the pattern does not match.
