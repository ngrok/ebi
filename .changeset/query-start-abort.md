---
"@ngrok/ebi": patch
---

A request that ends in the step between a route's `prefetch` and the start of its queries now calls no query function. Before, each declared query function ran for a request with no reader, with a signal that was not aborted.
