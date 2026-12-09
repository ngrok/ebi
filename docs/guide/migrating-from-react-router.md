# Migrating from React Router 8

ebi keeps the React Router route-module shape: a default component, `loader`, `action`, and `meta`. Most route files move with no edit. The router entry points and `routes.ts` change.

## What maps one to one

| React Router 8                                                                                                | ebi                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `route("/path", "./file.tsx")`                                                                                | `route("id", "/path", { server: () => import("./file") })`                                                                                     |
| `layout("./file.tsx", [...])`                                                                                 | `layout("id", { server: () => import("./file") }, [...])`                                                                                      |
| `index("./file.tsx")`                                                                                         | `route("id", "/parent", { ... })`, with the parent's full path                                                                                 |
| `prefix("/p", [...])`                                                                                         | Write the full path in each child route                                                                                                        |
| `loader`, `action`, `meta`                                                                                    | The same exports, on a server route; `meta` merges by key, see [Head tags](./routing.md#head-tags)                                             |
| `handle.prefetch` (our `@pkg/query-prefetch` contract)                                                        | `prefetch` on the route                                                                                                                        |
| `<Outlet />`                                                                                                  | `Outlet` from `@ngrok/ebi/client`                                                                                                              |
| `<Outlet context>`, `useOutletContext`, `useOutlet`                                                           | The same names from `@ngrok/ebi/client`; a server layout passes only values that go to the browser                                             |
| `useLoaderData`, `useActionData`, `useNavigation`, `useNavigate`, `useLocation`, `useSearchParams`, `NavLink` | The same names from `@ngrok/ebi/client`                                                                                                        |
| `useRevalidator`                                                                                              | The same name from `@ngrok/ebi/client`; after an action, layouts revalidate too, as with React Router's `shouldRevalidate` defaults            |
| `useFetcher` with `fetcher.load`, `useSubmit`                                                                 | The same names from `@ngrok/ebi/react-router`; `load` reads a `resource()` route; `useSubmit` sends form fields, JSON, or text to a page route |
| `redirect`                                                                                                    | `redirect` from `@ngrok/ebi/server`                                                                                                            |
| `data(value, { headers })`, and the `headers` export                                                          | The same: `data` from `@ngrok/ebi/server`, and `headers` on a server route, see [Response headers](./routing.md#response-headers)              |
| `ErrorBoundary`, `useRouteError`, `isRouteErrorResponse`                                                      | The same names; the hooks come from `@ngrok/ebi/client`, and `notFound()` from `@ngrok/ebi/server` sends a 404                                 |
| `handleError` in `entry.server`                                                                               | The `handleError` export of the routes file, see [Report server errors](./routing.md#report-server-errors)                                     |
| `<Link prefetch="intent">`                                                                                    | A plain `<a href>`, or a typed `Link` from `@ngrok/ebi/client`: every link prefetches on intent                                                |
| `href()` from the route typegen                                                                               | `href()` from `@ngrok/ebi`, typed from the registered route table with no codegen                                                              |
| `Route.LoaderArgs`, `Route.ActionArgs`, `Route.ComponentProps` from the route typegen                         | `LoaderArgs<Path>`, `ActionArgs<Path>`, `RouteProps<typeof import("./route"), Path>` from `@ngrok/ebi`                                         |
| `<Form method="post">`                                                                                        | A plain `<form method="post">`                                                                                                                 |

## The compat module

The `ebi()` Vite plugin aliases `react-router` to `@ngrok/ebi/react-router`. A shared package that imports `Link`, `Form`, `href`, `redirect`, `matchPath`, `matchRoutes`, `parsePath`, `useMatch`, or the hooks above builds with no edit. `matchRoutes`, `matchPath`, `useMatch`, and `parsePath` follow React Router 8.5.3's algorithm, so they give the same route, params, and pathnames, also for ranking, optional parts, encoded slashes, and case rules. So you can move one app at a time while shared packages still serve React Router apps.

The types of `@ngrok/ebi/react-router` come from `react-router` itself, an optional peer dependency. With `skipLibCheck: false`, keep `react-router` installed, as a shared package that still serves React Router apps already does, or TypeScript cannot read the module's declarations (TS2307). Alias `react-router` only in Vite, as the `ebi()` plugin does. A `paths` entry in `tsconfig.json` that maps `react-router` to `@ngrok/ebi/react-router` makes the declarations import themselves (TS2303).

These compat exports are stubs today: `Meta`, `Links`, `Scripts`, and `ScrollRestoration`. `useBlocker` works as in React Router for links, `navigate()`, form submits, and back or forward, and takes React Router's `BlockerFunction`. One difference: its state never becomes `proceeding`. Code that disables controls while `proceeding` has no effect. Remove them from the root layout. ebi writes the head and the scripts itself, and restores scroll on back and forward.

## Step by step

1. Make the app ESM only on Node.js 26 LTS: `"type": "module"` and `"engines": { "node": "^26.15.0" }` in `package.json`, and no `.cjs` config files. See [Getting started](./getting-started.md#install).
1. Install ebi and replace `@react-router/dev`'s plugin with `ebi({ routes: "./app/routes.ts" })` in `vite.config.ts`. Delete `react-router.config.ts`.
1. Rewrite `app/routes.ts` with `layout` and `route`. Give each route an id. Choose `server` for a route with a `loader` or an `action`, and `client` for a route that loads its data with TanStack Query.
1. Make `root.tsx` render the whole `<html>` document with an `Outlet` in the body. Remove `Meta`, `Links`, `Scripts`, and `ScrollRestoration`: the router restores scroll itself.
1. Move each `handle.prefetch` to the route's `prefetch`. Remove the `IntentPrefetchListener`: the router prefetches on intent.
1. Mark the interactive components of server routes with `"use client"`.
1. If the app uses the React Compiler, skip the `rsc` environment in its Vite plugin, as with `applyToEnvironment: (env) => env.name !== "rsc"`. If the plugin has its own `applyToEnvironment`, such as `@rolldown/plugin-babel`, call it too. The compiler's memo cache does not run in server components, and the build stops with `EBI_COMPILER_IN_RSC` until you do.
1. Move each server route's `handle` into a `"use client"` module, as in [Route handles](#route-handles).
1. Run `ebi routes` to check the table, then `vite build`. Each error has a code: run `ebi explain <code>` for its fix.
1. Serve with app-server and `ebiAdapter()`, as in [Deployment](./deployment.md).

## What changes in behavior

- A server route sends no route code to the browser. A component that uses state or effects must be in a `"use client"` module.
- A route's `headers` sets the headers of a document only, not of a navigation payload. Each `Set-Cookie` from `data()` goes out, also on a navigation, and a response that sets one is `private, no-store`. A prerendered page's `headers` cannot set a cookie.
- `clientLoader` and `clientAction` do not exist. A client route loads data with TanStack Query.
- A prefetched navigation makes no request. React Router makes one for each navigation.
- A URL with no route sends a 404 and renders the outer layout's `ErrorBoundary`. See [Routing](./routing.md#errors-and-not-found-pages).
