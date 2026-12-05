---
"@ngrok/ebi": patch
---

The dev server now turns Query on or off after a save that empties a file and then writes it. Before, the server could read the empty file and miss the write, so a new route `prefetch` kept `EBI_QUERY_OFF` until the next save.
