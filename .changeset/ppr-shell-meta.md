---
"@ngrok/ebi": patch
---

A page with a PPR shell now sends the `meta` tags of the request in its HTML. The shell holds the tags that the page and its layouts returned at build time, and a request got the shell also when its `meta` returned other tags, such as a `robots` tag for one search param. Only the browser replaced them after hydration, so a crawler read the tags of the build. A request whose tags differ from the build's now gets a full render of the page, with no shell.

A prerendered page whose `meta` returns a value that is not plain JSON, such as a `bigint` or a `Date`, gets no shell: the build prints a notice, and each request renders the page.
