---
"@ngrok/ebi": patch
---

A Suspense boundary that hydrates after a client navigation now keeps its state. Before, a navigation that committed first made the boundary's router hooks read the new URL while React hydrated its HTML for the old one, so React rendered the boundary again in the browser (error 418), and typed input in it was lost. The router hooks now hydrate with the document's first router, then render again with the current one (#76).
