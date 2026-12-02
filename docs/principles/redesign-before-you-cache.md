# Redesign before you cache

Make the slow path fast before you add a cache. Add a cache only when a benchmark shows that it beats the best design with no cache. Then give it a size limit, and derive its key from each input of the result.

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

**In this repo:**

- The client segment cache in `src/client` keeps the segments of recent navigations, with a size limit. It is correct only because `src/core` derives each segment key from the route and each input of its payload. See [derive, don't sync](./derive-dont-sync.md).
- `src/query` lets TanStack Query own the data cache, so the framework keeps no second cache of query data.
- The static shell on the CDN holds only what each visitor gets. The dynamic holes stream per request.

**Enforced by:** review.
