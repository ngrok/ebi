# Redesign before you cache

A cache is a smell: it says that the design does slow work too often. First remove the need for it: do the work at build time or at module scope, make the slow path fast, or give the result an owner that keeps it only as long as it is used. Add a cache only when a benchmark shows that it beats the best design with no cache. Then give it a size limit, and derive its key from each input of the result.

**Why:** A cache does work of its own: it computes a key, finds the entry, checks that the entry is still valid, and holds memory in the browser or in each server process. That work can cost more than a design that is fast with no cache. A stale entry shows the wrong data. A key that does not hold each input of the result can show the data of one visitor to a different visitor. So a cache is a risk to correctness and to security, not only a speedup.

**Applies to:** code.

**Signs you missed it:**

- A `Map` or a module-level value that keeps results across requests or navigations with no size limit.
- A memo around work that the build can do one time, such as a parse of the route patterns.
- A validity check, such as a hash or a parse, that costs about as much as the work that it skips.
- A segment key or a query key that does not hold each input of the result, such as a search param or the signed-in user.
- A segment cache entry that an action does not drop when the action changes its data.
- A server-side cache that keeps per-visitor data across requests.
- A prerendered shell that holds data that changes with the visitor.
- A cache with no benchmark of the same path with no cache.
- A cache whose only job is to hide a slow lookup, such as a memo of route matches. Make the lookup fast instead.
- A time to live that copies another one, such as a client freshness time and an HTTP `max-age` for the same payload.

**In this repo:**

- Route matching has no cache. `compileRoutes` builds a static lookup one time, so a match costs less than a lookup in a memo would. `test/micro/routes.bench.ts` measures it.
- The client router in `src/client` has no segment cache. Each segment has one owner: the view on screen keeps its layouts, each of the last 20 history entries keeps the page it left, and the one prefetch gives its page to the click that follows it. An action drops the kept pages and the prefetch. Layout reuse is correct only because `src/core` derives each segment key from the route and each input of its payload. See [derive, don't sync](./derive-dont-sync.md).
- `src/query` lets TanStack Query own the data cache, so the framework keeps no second cache of query data.
- The static shell on the CDN holds only what each visitor gets. The dynamic holes stream per request.

**Enforced by:** review, and the budgets of `pnpm run bench:micro` for each hot path that a cache would otherwise hide.
