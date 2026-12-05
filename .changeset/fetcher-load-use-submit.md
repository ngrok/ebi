---
"@ngrok/ebi": patch
---

Add `fetcher.load(href)` to `useFetcher()` and `useSubmit()` to `@ngrok/ebi/react-router`.

`fetcher.load` reads a `resource()` route with a GET and no navigation. `data` holds its JSON, or its text. A newer call aborts the older one, and `load` keeps one identity. A page route throws the new `EBI_FETCHER_LOAD_TARGET`.

`useSubmit()` submits fields from code. A POST is a form's client submit, so a blocker can stop it, and the promise ends after it. A GET navigates with the fields as the search. A JSON or text `encType`, or another method, throws the new `EBI_SUBMIT_UNSUPPORTED`.
