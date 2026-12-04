---
"@ngrok/ebi": minor
---

Add `LoaderArgs<Path>`, `ActionArgs<Path>`, and `RouteProps<Module, Path>` to `@ngrok/ebi`, in place of React Router's `Route.LoaderArgs`, `Route.ActionArgs`, and `Route.ComponentProps`. They type `params` and the validated `search` from the registered route table, and `loaderData` and `actionData` from the route module, with no code generation. With no path, as for a layout, `params` is any params and `search` is the raw search params. A module whose `loader` or `action` uses them still fits `route()`.

Fix the search type of a registered page with no `search` schema: `useSearch()` and `LoaderArgs` read it as raw search params (`SearchRecord`), not `unknown`.

**Breaking:** `href()` now takes only search values (`string`, `number`, `boolean`, `null`, `undefined`, or an array of strings, numbers, and booleans) in `search` for a registered page with no `search` schema. Before, it took any value. A call that passes an object, a `Date`, or another value now fails typecheck. Convert the value to a string before you pass it.
