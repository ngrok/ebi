# Do only what the response needs

Before you make work faster, find out whether the response needs it. Remove each render, encode, decode, copy, fetch, and parse whose result the response does not use, or that gives a result the build already has.

**Why:** Work that does not need to happen is the cheapest work to remove, and it removes its bugs too. Fast code that does the same work twice is still slower than code that does it once. In this repo, a document with no PPR shell rendered its Flight payload twice. Removing the second render cut server CPU by 10.6% with no new code path.

**Applies to:** code. The server entries, the prerender, the client router, and the build.

**Signs you missed it:**

- The same tree rendered, encoded, or decoded two times for one response.
- A value encoded on one side and decoded on the same side, such as a Flight round trip inside one process.
- A request that fetches data the page does not show, such as a loader on a hover that the click may never follow.
- A per-request computation whose result is the same for each request since the last build.
- A profile where most of the time goes to serialization or copies, not to the app's own work.
- An optimization of a step before anyone checked whether the step is needed.

**In this repo:**

- #55 removed the second Flight render of a document with no PPR shell.
- A PPR document of a client page takes its layouts from the build. A request renders no layout to Flight, and the server decodes none. One stream reads the HTML and the Flight data, with no `tee` and no `TransformStream` between them.
- [Subtract before you add](./subtract-before-you-add.md) removes a cause before it is guarded. This rule removes work before it is optimized.

**Enforced by:** review of each profile in a performance PR, the server CPU budget in `test/bench-budgets.ts`, and fixture checks that count renders, such as `/renders` in the site fixture.
