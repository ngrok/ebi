---
"@ngrok/ebi": patch
---

A cookie with no `Path` that a loader sets on a client navigation now gets the same path as on a document load, such as `/settings` for `/settings/theme`. Before, it got the payload's path, `/settings/theme`, so a redirect to a sibling page did not get the cookie.
