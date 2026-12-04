---
"@ngrok/ebi": patch
---

Add `useMatch`, `matchRoutes`, and `parsePath` to `@ngrok/ebi/react-router`, so shared code that uses them builds with no edit. They follow React Router 8.5.3's algorithm: the same route, params, `pathname`, and `pathnameBase`, also for optional parts, partial params such as `:name.json`, encoded slashes, absolute children, trailing slashes, and a basename. A tree that React Router rejects, such as an index route with children, throws the same error. The module also exports React Router's `RouteObject`, `RouteMatch`, `PathPattern`, `PathMatch`, and `ParamParseKey` types.

The types come from `react-router` itself, which is now an optional peer dependency. Install it to type code that uses them; nothing from it ships in the built JS.
