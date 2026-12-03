# Keep the hot path lean

Do each piece of work once, at the earliest point that has its input: the build, then module scope, then the request or the navigation. Code that runs for each request, each navigation, each chunk, or each render does only the work that depends on that input.

**Why:** Each request runs the route match and the render, each chunk of a Flight or HTML stream runs each transform, and each pointer move over a link can start the intent prefetch. A small cost at that point repeats many times, and it adds to the time to first byte or to the navigation that the visitor waits for. Work in the build runs one time for each deploy.

**Applies to:** code. The hot path is the route match, the request scope, each stream transform, the client router, the segment owners, the prefetch listeners, each hook that a render calls, and each function that they call.

**Signs you missed it:**

- A request or a navigation that computes a value from the routes or the build only, such as the route table, a parsed pattern, or a set of paths. Move it to the build or to module scope.
- Independent awaits in sequence. Start them together with `Promise.all`. Await in sequence only when a call needs an earlier result, or when the order is part of the contract, such as an action before the revalidation that it causes.
- `Promise.allSettled` when the first match wins. A slow, unrelated read then hides a match. Start the reads together, and await them in order. Give each read a rejection handler when it starts, because a read that fails after the first match otherwise rejects with no handler.
- A `Promise.all` whose branch can fail when a retry can start the same work. Let each branch settle before you throw, or the work in flight races the retry.
- One URL that the code parses two times, such as `URL.canParse(x)` then `new URL(x)`, or the router and a hook that each parse `location.href`. Use `URL.parse(x)`, which returns `null` for a URL that is not valid. Give `new URL` a string base, not a parsed `URL`. Parse a constant URL one time, at module scope.
- A listener on each link, where one delegated listener on the document does the job.
- A pointer handler that does work before the 65 ms dwell ends.
- An allocation for each request, navigation, or chunk that one allocation at module scope can replace: a closure, an object, an array copy, a `TextEncoder`, or a regular expression from `new RegExp`.
- A data layout that the hot loop does not need. A `Map` for a few fixed keys can be an array index or a `switch`. An array of booleans can be bit flags in one number. An array of objects can be parallel arrays when one loop reads one field of many items. Change a layout only when a benchmark shows the gain.
- A regular expression literal that moves to module scope for speed. The JavaScript engine keeps the compiled form of each literal, so the gain is small. A module-scope expression with the `g` or `y` flag keeps `lastIndex` between calls, so set `lastIndex` before each `exec`.
- A speedup with no benchmark. See [explain the number](./explain-the-number.md).

**In this repo:**

- `compileRoutes` in `src/core` compiles the route table one time, at module scope: a static path is one `Map` lookup, and a path with params tries only the patterns with its segment count and first segment. It walks the path by index, with no split, and decodes only a path with a `%`. The server and the client router each keep one compiled matcher.
- `src/client` starts the intent prefetch from one delegated listener, and only after the 65 ms dwell, so a pointer that crosses a page of links starts no work.
- `src/server` starts each loader and each prefetch query of a route together, and it does not wait for one to start the next.

**Enforced by:** `ebi/prefer-url-parse`, which finds `URL.canParse(x)` then `new URL(x)` in one function. `pnpm run bench:micro --check` in CI, which fails when a hot path in `test/micro/*.bench.ts` costs more than its budget. Each budget is a ratio to a control in the same run, so it holds on a slow runner. Add a case for each new hot path. Review for the rest, with a benchmark for each claim of a speedup.
