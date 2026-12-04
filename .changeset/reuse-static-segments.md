---
"@ngrok/ebi": patch
---

A PPR page with a client route no longer decodes its document's Flight on the server for each request. The build stores the Flight of the page's layouts, and the server decodes it one time. Each request then renders only the page's holes from it. This applies when no layout has loader data and the prerender read neither `dynamic()` nor `nonce()`. The server CPU for each request goes down by about 12%.
