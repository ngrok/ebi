---
"@ngrok/ebi": minor
---

The answer to a navigation or a submit that holds no rendered segment is now JSON text with the `content-type` `application/vnd.ebi+json`: a redirect, and the data of a `useFetcher` action when JSON holds it. Before, each such answer was Flight (`text/x-component`). An answer with a segment, or with action data that JSON does not hold, such as a `Date`, is still Flight. The request of a redirect uses 19 µs less server CPU (66 → 47 µs in the app fixture), and the browser reads the answer with no Flight decode.

**Breaking:** middleware or a proxy that reads the `content-type` of these answers must take both types. An action's own `application/json` `Response` is still not a payload.
