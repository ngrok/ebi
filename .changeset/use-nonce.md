---
"@ngrok/ebi": patch
---

Add `useNonce()` to `@ngrok/ebi/client`. It gives an inline script in a client component, such as the theme script of a client root layout, the document's CSP nonce: the same value as `nonce()`, so a PPR shell holds the placeholder that each request fills in. Before, a client component had no nonce in a prerender, and the CSP blocked its script on each PPR page.
