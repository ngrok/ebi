# Derive, don't sync

Compute a value from the source that already holds it. Do not copy it into a second place and keep the two in step.

**Why:** Two copies of one fact disagree sooner or later. In a framework, the copy that drifts is often a list beside the route: a second list of queries to prefetch, a cache key that leaves out a param, or a manifest that the build wrote before the routes changed.

**Applies to:** code.

**Signs you missed it:**

- A route whose queries an app lists two times, such as one list for the server prefetch and one for the client.
- A segment key or a query key that leaves out an input that changes the result, such as a search param.
- A module-level copy of a value that a request or a route definition can give from its source.
- A hand-written list of routes, files, or prerendered paths that the build can record.

**In this repo:** a route's `prefetch` declaration is the one list of its queries. The intent prefetch in `src/client`, the fetch on click, and the server prefetch in `src/server` all read it, so the app never keeps a second list in step. `src/core` derives each segment key from the route and its params. The Vite plugin in `src/vite` records the routes and the prerendered paths, and `src/cli` prints that record. Nobody lists them by hand.

**Enforced by:** review.
