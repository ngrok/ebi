---
"@ngrok/ebi": minor
---

The answer to a navigation or a submit that holds no rendered segment is now JSON text with the `content-type` `application/vnd.ebi+json`: a redirect, and the data of a `useFetcher` action when JSON holds it. Before, each such answer was Flight (`text/x-component`). An answer with a segment, or with action data that JSON does not hold, such as a `Date` or one object in two places, is still Flight. The router asks for the JSON type in the `accept` header of each request, and a request that does not name it, such as one from a tab that loaded before the deploy, still gets Flight. Each of these answers has `Vary: Accept`, also beside a loader's own `Vary`, so a cache that a loader's `Cache-Control` allows keeps one answer for each format. The request of a redirect uses 17 µs less server CPU (69 → 52 µs in the app fixture), and the browser reads the answer with no Flight decode.

**Breaking:** middleware or a proxy that reads the `content-type` of these answers must take both types. An action's own `application/json` `Response` is still not a payload.
