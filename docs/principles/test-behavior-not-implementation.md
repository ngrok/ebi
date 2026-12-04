# Test behavior, not implementation

Assert what a visitor or a caller sees: the status, the HTML, the rendered text, the URL after a navigation, the requests that a navigation makes, an error code, a return value, or when a stream sends its chunks and ends.

**Why:** A test that mirrors the code turns red on each refactor and stays green on a real bug. The team then learns to make the test match instead of reading the failure.

**Applies to:** code.

**Signs you missed it:**

- An assertion on an internal call count or a private variable, such as the number of kept pages in the router.
- A mock of the router or of TanStack Query where a fixture can run the real one.
- A constant asserted against a copy of itself.
- A sleep that waits for a stream, a timer, or the prefetch dwell. Use fake timers or wait for the event.
- A test with no answer to "what one-line change turns this red?"
- A guard, a branch, or a condition that you can delete with no failed test. Delete it in a scratch copy, then add the test that fails.

**In this repo:** tests send requests to the fixtures `test/fixtures/site` and `test/fixtures/app`, and read the response as a browser does. Navigation tests count the requests in the network log. `src/core` tests call its functions with values.

**Enforced by:** oxlint `ebi/no-only-to-be-defined`, `ebi/no-config-teardown`, and `ebi/no-sleep-in-tests`; review for the rest.
