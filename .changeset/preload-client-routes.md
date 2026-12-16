---
"@ngrok/ebi": patch
---

A document now asks the browser for its client code with its HTML. Its head has a `modulepreload` link for the browser entry and each chunk that the entry imports, and for the module and the `prefetch` chunk of each client route that renders. Before, the browser found each script only when the script before it ran: one round trip for the entry, one for the router, and one for each client layout and page.

A document also has the stylesheets that a client route's module imports. Before, they loaded only when the module ran, so a client route had no styles until its JavaScript loaded, and none with JavaScript off.

- A stylesheet of a route in the first HTML is in the head, and it holds the first paint until it loads, as a server route's stylesheet does. A stylesheet of a route in a hole, such as a page that waits for its queries, comes with the hole, and the hole shows when the stylesheet loads.
- Each stylesheet has the request's nonce. A document with a nonce also has `<meta property="csp-nonce">` in its head, so Vite's loader gives the nonce to a stylesheet that it adds for a dynamic import.
- The stylesheets of a document are in route order, with those of its server routes, and a module's stylesheet comes after those of the modules that it imports. A page's rule overrides its layout's rule, as it does after a navigation.

A PPR shell holds the links of its path. A route that does not render, such as a page under a layout with no `<Outlet />`, gets none. A document preloads a `prefetch` chunk only for a client route. The URL of each link comes from the app's `experimental.renderBuiltUrl`, if it has one. Development has no link, because Vite serves each module by itself.
