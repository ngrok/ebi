---
"@ngrok/ebi": patch
---

A document whose routes are all client routes now renders once, to HTML. Before, the server rendered the page to Flight and then decoded that Flight data again to render the HTML. Now JSON in one inline script carries the page's data, and the page's queries follow as JSON, as on a PPR shell. On the `app-client` fixture, this cuts the server CPU of `/live/endpoints` from 1.38 ms to 1.06 ms per request. A page with a server route still sends Flight data.
