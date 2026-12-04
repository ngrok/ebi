---
"@ngrok/ebi": patch
---

A server page that is not prerendered now keys its segment by the sorted query, also with no `search` schema. Before, a client navigation that changed only the query, such as an action's redirect from `/setup` to `/setup?step=codes`, rendered the cached page, and the loader did not run. A prerendered page, a partial prerender, and a client page still ignore the query.
