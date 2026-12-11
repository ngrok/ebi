---
"@ngrok/ebi": minor
---

A PPR page now ends the queries under a `dynamic` route whose component throws a `Response` when it renders, such as with `notFound()` or `redirect()`. Before, a query that never answered held the document open for 30 seconds, and the document held the data of each query that ended after the component refused the visitor. The signal of those queries now aborts at once, and the data of a query that ends after that is not sent.

Breaking, in development only: a `dynamic` layout whose component throws a `Response` now fails with the new error `EBI_DYNAMIC_RENDER_RESPONSE`. Move the check into the layout's `loader`:

```tsx
// Before
export default function Gate(): ReactNode {
	if (!session()) {
		throw notFound();
	}
	return <Outlet />;
}

// After
export function loader(): null {
	if (!session()) {
		throw notFound();
	}
	return null;
}
```

Production renders such a layout as before. Why the error: the server starts the queries of the routes under the layout before its component renders, so data that is ready before the component throws is in the document. A loader that refuses the visitor sends none of that data.

Not covered: a component that the layout renders, such as a check in a `<Suspense>` hole, and a full render with no PPR shell. Refuse the visitor in a loader.
