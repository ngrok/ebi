# Validate at the boundary

Parse untrusted input once, where it enters: the URL path and search params, form data, a request header, an environment value, a route definition, or a Flight payload from the server. Inside the boundary, trust the parsed type. Check route definitions at build time, so that a bad value never waits for the first visitor.

**Why:** A check at the entry gives one clear failure. Checks spread through the code repeat the work, miss a path, and let a bad value travel far before it fails. A route error at build time stops a deploy. The same error at request time stops traffic.

**Applies to:** code.

**Signs you missed it:**

- The same `typeof` or `== null` guard in several functions that receive one value.
- A cast on data from `JSON.parse`, `process.env`, `FormData`, or search params.
- A route error that shows only on the first request to that route.
- A redirect target from the request that goes into a `Location` with no check.
- An action that reads form fields with no parse, so a bad field is a 500 and not an error that the form shows.

**In this repo:**

- The rsc entry in `src/server` checks the route table when it loads. A bad table stops `vite build` with an error code. In `vite dev`, each request answers with the error until an edit fixes the table.
- `src/core` parses the params of a route match one time, and each loader, action, and `prefetch` gets the parsed values.
- `src/server` parses an action's form data before the action runs.

**Enforced by:** review, and a test for each parser.
