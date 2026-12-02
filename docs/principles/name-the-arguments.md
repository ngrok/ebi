# Name the arguments

A public function, route option callback, or hook takes its arguments by name. It has one of two shapes:

- **One object with named fields**, such as `loader({ params, request })` and `prefetch({ params, search })`.
- **A subject, then one options object.** When the function acts on one obvious value, that value comes first. Each value that changes how the function works goes in one options object, last. Examples: `navigate(to, { replace })`, `redirect(to, { status })`, and `prefetchRoute(href, { signal })`.

There are two exceptions. A function with one obvious argument, such as `useParams()` or `(error) => …`, takes it as it is. An API that copies a well-known API keeps the order of that API. Examples: `headers.set(name, value)`, a fetch handler's `(request)`, React's `startTransition(action)`, TanStack Query's `useQuery(options)`, and each `src/compat` export that copies a `react-router` signature.

**Why:** A name at the call site tells the reader what each value is. A caller takes only the fields that it needs, with no `_` placeholder for the others. Two values of one type cannot change places by mistake. A later release can add a field with no breaking change. The options object is last, so a call with no options drops it.

**Applies to:** code. Each export, each route option, each hook, and each type that an app implements.

**Signs you missed it:**

- A callback with a `_` or `_params` placeholder for an argument that it does not use.
- Two parameters of one type, such as `(pathname: string, search: string)`.
- Two positional values before the options, such as `matchRoute(routes, pathname, options)`.
- An optional positional value, such as `prefetchRoute(href, signal?)`.
- An options object before the subject, such as `navigate(options, to)`.
- A doc that says "the second argument is …".
- A release that adds a parameter to a callback at the end of its list.

**In this repo:**

- Each route option callback takes one object: `loader`, `action`, `prefetch`, and the error boundary props.
- Each hook in `src/client` that takes options takes one object, last.
- The object costs one allocation for each call. On the hot path, measure it. See [keep the hot path lean](./keep-the-hot-path-lean.md).

**Enforced by:** review. `eslint/max-params` caps each function at three parameters, and `ebi/no-boolean-positional-param` rejects a boolean positional parameter.
