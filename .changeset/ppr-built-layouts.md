---
"@ngrok/ebi": patch
---

A PPR document of a client page no longer renders its layouts to Flight for each request. The build stores the Flight text of the render that made the shell, when no layout has a `dynamic()` hole, reads `nonce()`, or has loader data. A request then renders only the page's segment, and the server and the browser read the layouts from the build's text. Each loader and each `meta` still runs on each request. A layout whose loader returns other data than at build time renders for that request, as before.

A PPR shell now goes out only when the `meta` tags of the page's layouts are the tags in the shell. A request whose layout returns other tags, such as a `robots` tag for one URL, gets a new render of the whole document. Before, its HTML held the build's tags, and only the browser replaced them.

The shell of a PPR document now leaves in one write with the build's layouts and the start of the payload, so the browser starts to hydrate the shell before the data arrives. The HTML of a hole and its Flight data leave in one write. A shell with an empty prelude sends no script before the doctype.

A static layout of such a page now hydrates from the build's output, as its HTML already did. Before, the browser got the output of the request, which could differ from the HTML.

On the app fixture's `/endpoints`, the server CPU for each request goes down by about 5%: 1.50 ms to 1.43 ms, the mean of 15 sets of server processes at 400 requests/s, main and the branch in turn. TanStack Start measures 1.11 ms and React Router 8 measures 1.26 ms in the same runs.
