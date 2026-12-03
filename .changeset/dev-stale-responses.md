---
"@ngrok/ebi": patch
---

In `vite dev`, a segment response from before an edit no longer puts the old code's output in the router's cache, so a later visit shows the new output. A module that fails while the dev server warms up now loads again on the first request, instead of failing each request until the next save.
