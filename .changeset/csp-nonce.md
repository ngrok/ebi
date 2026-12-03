---
"@ngrok/ebi": patch
---

Give each inline script of a rendered or PPR page the CSP nonce of the request. The app-server adapter reads it from the request context, and another host passes it as `fetch(request, { nonce })`. A PPR shell gets each request's nonce, not one from the build. Add `nonce()` to `@ngrok/ebi/server` for an app's own inline scripts, and the `EBI_CSP_NONCE` error for a nonce that is not base64.
