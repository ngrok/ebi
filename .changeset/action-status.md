---
"@ngrok/ebi": patch
---

A form or a `useFetcher` submit that gets an answer that is not Flight, such as the 403 of the origin check, a 405 from a route with no action, or a 500 page, now renders the nearest `ErrorBoundary` with that status. Before, the page showed nothing and the browser logged an error. A 2xx answer, such as a 201, now leaves the page in place and clears the router's cache of other pages, because the action ran. A 401 and a redirect still load the form's target as a document.
