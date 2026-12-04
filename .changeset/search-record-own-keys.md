---
"@ngrok/ebi": patch
---

A search param with the name of an `Object.prototype` member, such as `?constructor=a` or `?toString=a`, is now a string in the search record, as each other param is. Before, `searchRecord`, a loader's `search`, a route `prefetch`, and `useSearch()` gave an array that held the inherited function, and `?__proto__=a` replaced the prototype of the record. A page with a `search` schema that reads only its own params gets the same output as before.
