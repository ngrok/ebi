---
"@ngrok/ebi": minor
---

A route's `meta` now sets the tags of its error page, as in React Router 8.

**Breaking:** `meta` also runs when the route's `loader` or `action` failed, with `error` set and `loaderData: undefined`. A `meta` that reads `loaderData` with no check throws on that page. The page then keeps its layouts' tags, and `handleError` gets the error. Check `error` first:

```tsx
import { isRouteErrorResponse } from "@ngrok/ebi/client";

export function meta({ loaderData, error }) {
	if (error != null) {
		const missing = isRouteErrorResponse(error) && error.status === 404;
		return [{ title: missing ? "Endpoint not found" : "Something went wrong" }];
	}
	return [{ title: loaderData.name }];
}
```

- `error` is what `useRouteError()` returns in the `ErrorBoundary`: `{ status, statusText, data }` for `notFound()` or a thrown `Response`, else an `Error`.
- The tags of the failed route replace its layouts' tags by key, so the error page has one title. Before, the page kept its layout's title, and a `<title>` in the `ErrorBoundary` gave a second one. Set the title in `meta`, not in the boundary.
- **Breaking:** when no route matches the URL, the outer layout's `meta` runs a second time, with the 404 as `error`, and the tags of that run render on the 404 page that the layout's `ErrorBoundary` shows. Before, that page had no tags of `meta`.
- `isRouteErrorResponse` now runs on the server too, from `@ngrok/ebi/client` and from the `react-router` alias, so `meta` can call it. Before, a call on the server threw.
- On an error page, `meta` sets only the tags of the document. A stylesheet link, an `itemProp` tag, and a JSON-LD entry do not render.
- A component that throws does not run `meta` again. A `dynamic` route runs no `meta` for its error, because it sets no tags of the document.
