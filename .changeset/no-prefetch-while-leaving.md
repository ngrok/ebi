---
"@ngrok/ebi": patch
---

The client router no longer prefetches after it starts a document load, such as after a 401 or a redirect to a login page. Before, the focus from the click armed the prefetch intent timer. When the next page was slow to answer, the old page then fetched the payload again.
