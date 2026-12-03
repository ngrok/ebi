# Add no round trips to a navigation

A prefetched navigation makes zero requests. A cold navigation makes at most one request for each missing segment and one for each query of that segment, and it starts them all together. Never add a request to a navigation: no probe, no poll, no version check, and no wait on one request before the next starts.

**Why:** A navigation must feel instant. Assets come from a cache near the visitor, but loaders and queries run on the app's servers, which can be far from the visitor. Each request in sequence adds its full network latency to the navigation, and the visitor sees the wait. In the prototype, a prefetched navigation took 88 ms with 0 requests, against 374 ms on React Router 8. A cold app navigation took 305–407 ms, against 939–977 ms.

**Applies to:** code.

**Signs you missed it:**

- A request on a navigation whose segments and queries the intent prefetch already holds.
- A request that starts only after another request of the same navigation ends, such as a child segment that waits for its parent, or a query that waits for its segment.
- A request for a layout that is on screen, or for a page that the history entry or the prefetch already holds and that no action made stale.
- Client code that sends a request before, after, or next to the navigation's requests, such as a version check or a probe.
- A timer that polls the server, or a check on each focus or visibility change.
- A server response that sends the client back to the server for its data, such as a redirect for each data request.
- A query that the server prefetch started and the browser fetches again after hydration.

**In this repo:**

- The `prefetch` declaration of a route drives each request. `src/client` and `src/query` start the intent prefetch on hover, focus, or touch after a 65 ms dwell, and the fetch on click if the prefetch has not started.
- The client router in `src/client` asks only for the segments that no owner holds: the layouts on screen, the page that a history entry left, and the page that the prefetch holds. It starts each segment request and each query together.
- An app route that has its code and data in the browser navigates with no request to the server.
- The server prefetch in `src/query` streams each query result into the HTML, so hydration fetches no query again. A query that misses the time budget finishes in the browser from the server's own request, not from a new one.

**Enforced by:** the navigation tests on `test/fixtures/app` and `test/fixtures/site`, which count the requests of each navigation; review for the rest.
