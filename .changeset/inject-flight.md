---
"@ngrok/ebi": patch
---

Send each server-rendered document about 1 ms sooner. ebi now writes the page's Flight data into the HTML with its own transform, in place of `rsc-html-stream/server`. The old transform held each batch of HTML for `setTimeout(0)`, at least 1 ms in Node, and decoded and encoded each HTML byte. The new one waits one turn of the event loop and passes the bytes through. The HTML that it writes does not change. On the app fixture, a server-rendered page answers in 0.90 ms instead of 2.07 ms (p50).
