---
"@ngrok/ebi": patch
---

Add `LoaderArgs<Path>`, `ActionArgs<Path>`, and `RouteProps<Module, Path>` to `@ngrok/ebi`, in place of React Router's `Route.LoaderArgs`, `Route.ActionArgs`, and `Route.ComponentProps`. They type `params` and the validated `search` from the registered route table, and `loaderData` and `actionData` from the route module, with no code generation.
