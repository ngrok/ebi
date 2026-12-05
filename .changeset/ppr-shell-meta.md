---
"@ngrok/ebi": patch
---

A page with a PPR shell now sends the `meta` tags of the request in its HTML. The shell holds the tags that the page and its layouts returned at build time, and a request got the shell also when its `meta` returned other tags, such as a `robots` tag for one search param. A crawler then read the tags of the build, and after hydration the head could hold the tags of the build and of the request. A request whose tags differ from the build's now gets a full render of the page, with no shell.

A page that would get a shell gets none when an attribute of a `meta` tag has a value that is not a string, a number, a boolean, or a `bigint`, such as an object. The build prints a notice, and each request renders the page. A JSON-LD entry is not an attribute, so its object keeps the shell.
