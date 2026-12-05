---
"@ngrok/ebi": patch
---

A document now asks the browser for its client code with its HTML. Its head has a `modulepreload` link for the browser entry and each chunk that the entry imports, and for the module and the `prefetch` chunk of each client route that renders. Before, the browser found each script only when the script before it ran: one round trip for the entry, one for the router, and one for each client layout and page.

The head also has the stylesheets that a client route's module imports. Before, they loaded only when the module ran, so a client route had no styles until its JavaScript loaded, and none with JavaScript off. A stylesheet in the head holds the first paint until it loads, as a server route's stylesheet does.

A PPR shell holds the links of its path. A route that does not render, such as a page under a layout with no `<Outlet />`, gets none. Development has none, because Vite serves each module by itself.
