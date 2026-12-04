---
"@ngrok/ebi": patch
---

Keep a page for its history entry only after that entry's own page commits. Before, a navigation that started while back or forward waited for a redirect target kept the page on screen under the wrong entry, so back showed it with no request, such as Contact at `/moved`. A fragment link clicked during the wait had the same result.
