---
"@ngrok/ebi": minor
---

The client build moves each route's `prefetch` into its own chunk, with the imports that only it reads. Before, the router imported the route table at startup, so an API client that `prefetch` imported loaded before the first paint. In the dashboard port, the router chunk goes from 205.6 KB to 22.7 KB gzip. The router loads the chunks when the browser is idle after hydration, and a hover or a click that comes first loads its chunk then. A document load does not wait for them.

Breaking: a `prefetch` in the routes file that reads a local name that is not an import now stops the build with `EBI_PREFETCH_CLOSURE`. This includes a module-level `const`, because the chunk would get a copy and not the same value. Move the value into a module and import it:

```ts
// Before: routes.ts
const keys = { endpoints: ["endpoints"] };
route("endpoints", "/endpoints", {
	client: () => import("./endpoints.tsx"),
	prefetch: ({ prefetch }) => prefetch({ queryKey: keys.endpoints, queryFn }),
});

// After: routes.ts, with `keys` in `./keys.ts`
import { keys } from "./keys.ts";
route("endpoints", "/endpoints", {
	client: () => import("./endpoints.tsx"),
	prefetch: ({ prefetch }) => prefetch({ queryKey: keys.endpoints, queryFn }),
});
```

A `prefetch` whose value is not a function, a method, or an import, such as `enabled ? plan : undefined`, `make()`, or `api.plan`, stays in the routes file and works as before, and so does an arrow that reads `this` of the code around it. An import that only a moved `prefetch` reads no longer runs at startup, so code that needs that module's side effects must import it itself.
