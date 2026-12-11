---
"@ngrok/ebi": minor
---

A route with a non-ASCII static path now matches a request. A browser and the URL parser give `/caf%C3%A9` for `/café`, and the router matched a static part of a path only in the spelling of the route table. So `route("cafe", "/café", …)` and `/café/:dish` answered 404 for each request, and a link to them loaded a document. The router now also matches the spelling of a request: the escapes of the URL parser, and `%7C` for `|`, which Chromium escapes. It keeps an escape that a route has: `/%7Eana` and `/~ana` are two routes, as before.

**Breaking:** two routes that spell one URL in two ways, such as `/café` and `/caf%C3%A9`, are now one path. The first one in the table gets each request, as for two routes with the same path. Before, the first one matched no request, and the second one got them. A page and a resource that spell one URL in two ways now stop the build with `EBI_RESOURCE_PAGE_CONFLICT`. Remove the route that no request reached.
