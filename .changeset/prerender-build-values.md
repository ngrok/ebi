---
"@ngrok/ebi": minor
---

The build now stops when a prerendered route puts a value that only the build has into static output. Before, each visitor got that value, and the page did not hydrate.

- `EBI_PRERENDER_PARAMS_LOADER` is now thrown. A prerendered route with params stops the build when its loader reads a param, or when the static part of its shell holds one. Before, the shell showed the build's marker, `__ebi__`, for each URL. Read params only in a dynamic hole: after `await dynamic()` in a server component, or in a client route that declares `prefetch`. Or remove `prerender: true` from the route.
- A splat (`*`) at the end of a path is a param in a prerender too. Before, `prerender: true` on `/docs/*` wrote a page at the literal path `/docs/*`. Now the route gets a shell when it has a dynamic hole, and no static file. A prerendered resource with a splat gets no file, as one with a param: the server answers each request.
- Add `EBI_PRERENDER_ORIGIN`. A prerendered route stops the build when its static output holds the origin of its `url` or its `request`. Before, a canonical link from `url.href` was `http://ebi.local/`. Make the absolute URL from the site's origin in the app's configuration:

  ```ts
  // Before
  return [{ tagName: "link", rel: "canonical", href: url.href }];
  // After
  return [{ tagName: "link", rel: "canonical", href: new URL(url.pathname, process.env.SITE_ORIGIN).href }];
  ```

A prerendered concrete path that a route with params answers, such as `/a/b` after `/a/:x`, no longer gives that route a shell. Before, each URL of the route got the shell of `/a/b`.

When an earlier route answers the build's URL for a route with params, such as `/docs/:name` before `/docs/*`, the build prints a notice, and the server renders the page on each request. Before, the build rendered the earlier route and kept its shell.

The origin and the param marker of a build-time URL are now 15 random digits for each build. The build finds them as text, so a value that a route changes first, such as a param in base64, passes the check.

A build-time failure that is an `EbiError` now keeps its own code: one that a loader throws, and `EBI_SEARCH_INVALID` from the `search` schema of a prerendered server page with a loader. Before, the build reported `EBI_PRERENDER_ROUTE_ERROR` in its place.
