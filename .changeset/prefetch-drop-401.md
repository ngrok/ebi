---
"@ngrok/ebi": patch
---

A hover prefetch no longer keeps a page whose loader returns a 401, such as `data(value, { status: 401 })`. The click asks the server again, so a session that changed after the hover shows. A click that took the request before it answered still renders its answer.
