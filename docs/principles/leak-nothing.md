# Budget memory, and leak nothing

Memory is a budget, the same as bytes and time. Each value that the framework keeps has an owner and a limit, and it goes when its owner goes. Memory in the browser after many navigations, and in the server after many requests, must not grow.

**Why:** A leak does not fail a test. It makes a long session slow, then it stops a tab or restarts a server process. A dashboard tab stays open for days and makes thousands of navigations, and a server process answers millions of requests. A small leak per navigation or per request becomes a large one at that scale. So it needs a check that fails, not a review that guesses.

**Applies to:** code. In the browser: segment owners, the prefetch, hidden views, the Query cache, event listeners, timers, `AbortController`s, and history entries. On the server: per-request stores, `AsyncLocalStorage`, streams, the build's stored output, and module-level values.

**Signs you missed it:**

- A module-level `Map`, `Set`, or array that grows with each request or navigation.
- A listener, a timer, or an observer with no matching removal on unmount or on the next navigation.
- A stream or a fetch that nothing aborts when the visitor leaves the page or the request ends.
- A per-request value that a closure at module scope keeps after the response ends.
- A limit stated in a comment but not in the code, or a limit with no test.
- A memory claim with no measurement. See [explain the number](./explain-the-number.md).

**In this repo:**

- The router keeps segments by owner, not in a cache: the view, the last 20 history entries, and one prefetch. See [redesign before you cache](./redesign-before-you-cache.md).
- TanStack Query owns query data, with its own garbage collection time.

**Enforced by:** `pnpm run bench:memory --check` in CI. After many navigations, it reads the page's heap, DOM nodes, and event listeners after a forced garbage collection. Under sustained load, it reads the server's heap and how much the heap grows for each request. Each has a budget in `test/bench-budgets.ts`, and CI fails when memory grows over it. The bench reports the server's resident memory with no budget, because that number moves between CI runners with the same code. A server with a planted leak proves on each run that the bench shows one.
