---
"@ngrok/ebi": patch
---

A PPR document of a client page now renders no Flight data for the request. The server and the browser take the page's layouts from the Flight text of the build's document, and the page's queries go out as JSON text. Before, each request rendered the layouts and the query data to Flight and decoded them again for the HTML.

This applies when no layout of the page has a `dynamic()` hole, reads `nonce()` or `isPrerendering()`, or gets data from its loader at build time. Each loader and each `meta` still runs for each request. A layout whose loader returns data for the request renders for the request, as before.

Query data that JSON does not hold, such as a `Date`, a `Map`, or `undefined`, still goes out as Flight data, as does a query that misses its budget. One object in two places of a query's data arrives in the browser as two objects, as from `response.json()`.
