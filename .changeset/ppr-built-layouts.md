---
"@ngrok/ebi": patch
---

A PPR document of a client page no longer renders its layouts to Flight, and no longer decodes Flight on the server, for each request. The build stores the Flight of each layout that has no `dynamic()` hole, reads no `nonce()`, and has no loader data. A request then renders only the page's holes, and the browser reads the layouts from the build's text. Each loader and each `meta` still runs on each request. A layout whose loader returns data, or whose `meta` gives other tags than at build time, renders for that request as before.

The shell of a PPR document now leaves in one write with the layouts and the start of the payload, so the browser starts to hydrate the shell before the data arrives. The HTML of a hole and its Flight data leave in one write.

A static layout of such a page now hydrates from the build's output, as its HTML already did. Before, the browser got the output of the request, which could differ from the HTML.

On the app fixture's `/endpoints`, the server CPU for each request goes down by about 21%: 1.56 ms to 1.23 ms, the mean of 5 sets of server processes at 400 requests/s, main and the branch in turn. TanStack Start measures 1.24 ms and React Router 8 measures 1.42 ms in the same runs.
