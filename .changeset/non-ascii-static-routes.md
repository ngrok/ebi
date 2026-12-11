---
"@ngrok/ebi": patch
---

A route with a non-ASCII static path now matches a request. A browser and the URL parser give `/caf%C3%A9` for `/café`, and the router matched a static part of a path only in the spelling of the route table. So `route("cafe", "/café", …)` and `/café/:dish` answered 404 for each request, and a link to them loaded a document. The router now also matches the spelling of the URL parser, and the spelling with an escape for each character that RFC 3986 has no place for, such as `/series/%5Bv2%5D` for `/series/[v2]`. It keeps an escape that a route has: `/%7Eana` and `/~ana` are two routes, as before.
