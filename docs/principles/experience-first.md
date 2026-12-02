# Experience first

Judge a change by what the people on the other side get: the visitor who waits for the page, the developer who writes a route, the agent that runs the CLI and reads the errors, and the reader of the changelog.

**Why:** This framework exists so that each app does not solve prerendering, streaming, prefetch, and client caching again. A default that is easy to build and wrong for the common app moves that work back to every app. A page that is correct but slow, or a navigation that waits on the server with no need, fails the visitor.

**Applies to:** code, prose.

**Signs you missed it:**

- A default that is easy for the framework and wrong for the common app.
- A route option that works in one mode only, with no error in the other mode.
- A visitor who sees a failed navigation, a blank page, a layout shift, or a reload that they did not cause.
- A form that does nothing before its JavaScript loads.
- A build error that does not name the route, the bad value, and the fix.
- A changeset that describes the diff and not what changes for the app.

**In this repo:** the README lists what the framework does that each app otherwise builds by hand. Each item is an experience that the framework owns.

**Enforced by:** review.
