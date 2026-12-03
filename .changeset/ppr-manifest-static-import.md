---
"@ngrok/ebi": patch
---

The server reads the PPR manifest once, when it loads, with a static import. Before, each document request checked a memo.
