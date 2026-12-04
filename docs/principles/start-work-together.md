# Start work together, commit in order

Start each piece of work as soon as its input is known, and run independent work at the same time: the route's client code, its data (loaders and Query prefetches), and its segment payloads, in the browser and on the server. Commit the results in the order of the navigations and requests that started them, not in the order that they finish. Measure the time that a visitor waits (wall clock), not only the CPU time.

**Why:** A waterfall adds each step's wait to the next one. On a mobile network one round trip is about 150 ms, so a chain of three waits costs about 450 ms where one parallel wait costs 150 ms. CPU time does not show this cost: a waterfall can use less CPU and still be slower. Parallel work that commits out of order is worse than a waterfall, because it shows the wrong page or the wrong data. So the rule has two parts, and a change must meet both.

**Applies to:** code. The client router (a navigation, a prefetch, an action), the rsc and ssr entries (loaders, queries, segments, and the shell), the prerender, and the bench.

**Signs you missed it:**

- A navigation that loads the route's chunk, then fetches its payload, then starts its queries. All three can start from the URL.
- A loader or a query that waits for a parent layout's loader when it does not read the parent's result.
- A server render that waits for each segment in turn, or for all queries before it sends the shell.
- A result that commits without a check that it still belongs to the latest navigation, such as an action's answer after the visitor left the page.
- A benchmark that reports CPU time for a change that adds or removes a wait.
- A test that passes only because the parallel work finishes in one order on a fast machine. Run it under CPU load.

**In this repo:**

- The router starts the chunk, the payload, and the route's `prefetch` queries together from the URL, and a navigation commits only when it is still the latest one (`latestNavigation`).
- [Keep the hot path lean](./keep-the-hot-path-lean.md) covers `Promise.all` for independent awaits in one function. This rule covers the whole navigation and the whole request.
- [Stream, don't buffer](./stream-dont-buffer.md) sends each part when it is ready. This rule makes sure that each part starts as early as it can.

**Enforced by:** the fixture checks that count requests and check the committed page after a race (held POSTs, a click during a prefetch), and the bench, which reports navigation time as wall clock on the mobile profile.
