# Stream, don't buffer

Pass the Flight stream and the HTML stream through as streams. Send each part as soon as it is ready, read the next chunk only when the client pulls it, and cancel the render when the client goes away.

**Why:** A buffered page costs memory for its full size, and the first byte waits for the slowest loader. A streamed page shows its shell at once, and each slow part fills its hole when it is ready. With partial prerendering, the static shell comes from the CDN, and the server sends only the dynamic holes through React DOM's `resume`. A render that nobody cancels runs on after the visitor leaves.

**Applies to:** code.

**Signs you missed it:**

- `await response.text()`, `arrayBuffer()`, or a loop that collects chunks of a Flight or HTML stream.
- A transform that holds its output until its input ends, such as one that injects data at the end of the HTML.
- A loader or a query that blocks the shell when a `Suspense` boundary could stream it.
- A `resume` that renders the static shell again instead of only its holes.
- A server prefetch that waits for each query, when a query that misses its time budget can finish in the browser.
- A `ReadableStream` with no `cancel`, or a wrapper that does not pass a cancel to its source.

**In this repo:**

- `src/server` reads the HTML and the Flight data of a document in one stream, `withFlight`. It reads a source only when the client pulls, and a cancel stops the render.
- The build-time prerender keeps the postponed state of each shell, and a request resumes it with React DOM's `resume`, so the server sends only the holes.
- The server prefetch in `src/query` streams each query result into the HTML when it is ready. A query that misses the time budget does not hold the page: the browser resumes it from the request that the server started.
- `src/server` passes the request's abort signal to the render, so a closed connection stops the render.

**Enforced by:** the streaming tests, which read a response one chunk at a time; review for the rest.
