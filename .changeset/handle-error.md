---
"@ngrok/ebi": patch
---

Add a `handleError` export to the routes file, as React Router's `handleError` in `entry.server`. It gets each server error that ebi catches, with the request, the params, the route id, and the digest that `useRouteError()` returns. It does not get a thrown `Response`. With no `handleError`, ebi logs each error as before. The ssr and client builds drop `handleError` and each import that only it reads. On `@ngrok/app-server`, ebi also puts each error in `frameworkErrors`, so app-server's `errors()` sink reports it with `source: "framework"`.
