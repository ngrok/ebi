---
"@ngrok/ebi": patch
---

Add a `handleError` export to the routes file, as React Router's `handleError` in `entry.server`. It gets each server error that ebi catches, once for each request, with the request, the params, the route id, and the digest that `useRouteError()` returns. It does not get a thrown `Response`. The hook can be async; a hook that throws or rejects is logged. With no `handleError`, ebi logs each error as before. The ssr and client builds drop `handleError` with each import and private function that only it reads. A form of `handleError` that the build cannot drop, such as a re-export, stops the build with `EBI_HANDLE_ERROR_FORM`. On `@ngrok/app-server`, ebi also puts each error in `frameworkErrors`, so app-server's `errors()` sink reports it with `source: "framework"`.
