# Actions and forms

A server route handles a POST with its `action` export. The form works with no JavaScript. With JavaScript, the router submits it in place and renders only the page segment again.

## A form with an action

```tsx
// app/contact.tsx
import { redirect } from "@ngrok/ebi/server";

export async function action({ formData }) {
	const email = formData.get("email");
	if (typeof email !== "string" || !email.includes("@")) {
		return { error: "Enter an email address." };
	}
	await saveLead(email);
	return redirect("/thanks", 303);
}

export default function Contact({ actionData }) {
	return (
		<form method="post">
			<input name="email" aria-label="Email" />
			<button type="submit">Send</button>
			{actionData?.error == null ? null : <p role="alert">{actionData.error}</p>}
		</form>
	);
}
```

- The form is a plain `<form method="post">`. It posts to the current URL, so the page's own `action` handles it.
- The action gets `params`, `request`, `url`, and `formData`. `formData` is the parsed body of a form post (`application/x-www-form-urlencoded` or `multipart/form-data`). For another body, such as JSON, it is empty, and the action reads the body from `request`. A form body that does not parse, such as a `multipart/form-data` body with no boundary, answers 400 with the route's `ErrorBoundary`, and the action does not run.
- Return data to render the page again with `actionData`. After a success, each loader of the page runs again, its layouts' too, so a header that shows the changed data is current. For a validation error, return `data({ error }, { status: 422 })`: a 4xx or 5xx changes nothing, so only the page renders again, as in React Router.
- Return or throw `redirect(to, 303)` to go to another page after a success.
- A form that posts to another page goes to that page, as in React Router: the answer holds its page and its layouts, and the address bar shows its URL.
- After a success, the loaders read the cookies that the action set. The action's status, headers, and cookies win over its layouts'.
- An action that throws, such as `new Response("no", { status: 403 })` or an `Error`, renders the nearest boundary. The answer has the error's status, such as 403 or 500, for a document POST, a router submit, and a fetcher submit, as in React Router, so an access log and a monitor count it as a failure. An action's own 401 renders its boundary too. A 401 that is not ebi's answer, such as one from auth middleware, still loads the form's target as a document (see [Auth and caches](../../README.md#auth-and-caches)).
- The query string of the page stays on the POST, so tracking params such as `utm_source` reach the action.

A POST to a route with no `action` fails with `EBI_ACTION_MISSING`.

## Cross-site requests

A POST runs an action only when its `Origin` is the page's origin, so a form on another site cannot run it with the visitor's cookies (CSRF). Any other POST gets a 403 with `EBI_ACTION_ORIGIN`. Behind a proxy that changes the host, list the public hosts:

```ts
ebi({ routes: "./app/routes.ts", allowedActionOrigins: ["example.com", "*.previews.example.com"] });
```

A resource route's `action` gets the same check when the request has an `Origin` header. A request with no `Origin`, such as a webhook from a server, reaches it. The check does not replace the session check in each action.

## Without and with JavaScript

|                  | No JavaScript                  | JavaScript                                       |
| ---------------- | ------------------------------ | ------------------------------------------------ |
| Submit           | A full POST and a new document | A `fetch` POST, no document load                 |
| Success          | The page with `actionData`     | The page and its layouts, in the action's answer |
| Validation error | The page with `actionData`     | Only the page segment renders again              |
| Redirect         | A 303 to the new page          | A client navigation to the new page              |

`useNavigation()` returns the router's state, so a client component can show that a submit is in flight.

## In a client component

`useActionData()` from `@ngrok/ebi/client` reads the last result of the route's action in a client component below the route.

## Fetchers and revalidation

`useFetcher()` from `@ngrok/ebi/react-router` posts to an action with no navigation. Its `data` holds the result. After a success, the page's loaders run again in one more request, and `fetcher.state` is `loading` until the page shows the new data.

`useRevalidator()` from `@ngrok/ebi/client` runs the loaders of the page on screen again with no action, as for a retry button or a poll:

```tsx
const { revalidate, state } = useRevalidator();
<button disabled={state === "loading"} onClick={() => void revalidate()}>
	Retry
</button>;
```

The page and its layouts load in one request. Client routes keep their segments; their data is in TanStack Query. A newer call cancels an older one, and a navigation that starts first wins.

`fetcher.load(href)` reads a `resource()` route with a GET and no navigation, as for a check while the visitor types. Its `data` holds the JSON of the response, or its text when the response is not JSON. A newer `load` aborts the older one, and `load` keeps one identity, so an effect can depend on it:

```tsx
const probe = useFetcher<{ enforced: boolean }>();
const { load } = probe;
useEffect(() => {
	void load(`/api/sso?email=${encodeURIComponent(email)}`);
}, [email, load]);
```

An error status renders the nearest route boundary. A page route throws `EBI_FETCHER_LOAD_TARGET`: a page's data reaches the browser as rendered segments, not as JSON. After an action that changes data (a success or a redirect), and after `revalidate()`, a loaded fetcher loads its URL again, as in React Router, until a `submit` on the same fetcher. After an action, its GET goes out beside the page's read, so the fetcher waits for no extra round trip. As in React Router, that GET goes out before the page's read answers, so a cookie that a loader sets in the same reload, such as a refreshed session, reaches the fetcher's resource on its next load. Its answer shows once the page with the new data commits, never before it, and `revalidate()` and `useRevalidator()` stay `loading` until it does. A fetcher that the commit removes aborts its GET. After an action that leaves the page, such as a POST or a redirect to another page, the fetchers of the page it leaves load nothing.

`useSubmit()` from `@ngrok/ebi/react-router` submits fields from code. A POST is the same as a form's submit: a blocker can stop it, the action runs, and the page commits. The promise ends after that. A GET navigates to the action with the fields as the search. A POST to a resource route or another origin loads the document, as a form does.

With `encType: "application/json"`, the body is the JSON of the target, and the action reads it with `await request.json()`, as in React Router; `formData` is empty. `encType: "text/plain"` sends a string, for `await request.text()`. A JSON or text body goes only to a page route, with POST: a GET, a resource route, or another origin throws `EBI_SUBMIT_UNSUPPORTED`, as does a method other than GET and POST.

```tsx
const submit = useSubmit();
await submit({ name, plan }, { method: "post", encType: "application/json" });

export async function action({ request }: ActionArgs<"/accounts/new">) {
	const { name, plan } = (await request.json()) as { name: string; plan: string };
}
```

## Client routes

A client route has no `action`. Send mutations with your own code, such as a TanStack Query `useMutation`, and call `queryClient.invalidateQueries` after a success.
