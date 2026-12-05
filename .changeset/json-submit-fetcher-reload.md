---
"@ngrok/ebi": patch
---

`useSubmit()` sends a JSON body with `encType: "application/json"`, and a text body with `encType: "text/plain"`, to a page route's action, which reads it with `await request.json()` or `await request.text()`, as in React Router.

A fetcher that loaded data with `fetcher.load` loads it again after an action that changes data and after `revalidate()`, as React Router's fetchers do, so its data does not go stale after a mutation. It loads once the page with the new data commits.
