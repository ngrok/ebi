---
"@ngrok/ebi": patch
---

A search param with the name of an `Object.prototype` member, such as `?constructor=a` or `?toString=a`, is now a string in the search record, as each other param is. Before, `searchRecord`, a loader's `search`, a route `prefetch`, and `useSearch()` gave an array that held the inherited function, and `?__proto__=a` replaced the prototype of the record. A `search` schema gets the same record. So a schema that declares a param with such a name, such as `constructor`, now gets its string, or an array of strings when the param repeats.
