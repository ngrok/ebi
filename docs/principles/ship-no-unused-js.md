# Ship no unused JavaScript

A page ships only the client code that it runs. A server component costs 0 bytes in the browser. Client code goes into the bundle of a page only when that page renders it.

**Why:** Each byte of JavaScript costs the visitor a download, a parse, and an execution before the page responds, and the cost is highest on a slow phone. A marketing page that ships the code of the app's dashboard is slower for each visitor with no gain. In the prototype, site mode shipped 32–42% less first-load JavaScript on marketing pages than the same pages on React Router.

**Applies to:** code.

**Signs you missed it:**

- A `"use client"` boundary higher in the tree than the part that needs state, an effect, or an event handler.
- A page in site mode that loads the client router, the segment owners, or TanStack Query with no client route on it.
- A framework module that each page imports, such as the full route manifest or every route's code.
- A dependency in the client bundle that only the server uses, such as a Markdown parser or a date library for formatted text.
- A size change in a PR with no first-load number for each fixture page. See [explain the number](./explain-the-number.md).

**In this repo:**

- The rsc entry in `src/server` renders server components, so their code never reaches the browser.
- The browser entry in `src/client` loads the client router only on a page with a client route. Form enhancement loads only on a page with a form.
- The Vite plugin in `src/vite` splits client code by route, so a page loads the code of its own route only.

**Enforced by:** review, with the first-load JavaScript of each page in `test/fixtures/site` and `test/fixtures/app` for each change that adds client code.
