---
"@ngrok/ebi": minor
---

Add `useRevalidator()` to `@ngrok/ebi/client` and `@ngrok/ebi/react-router`. `revalidate()` runs the loaders of the page on screen again, its layouts' too, in one request, and `state` is `loading` until it ends. A newer call cancels an older one.

After an action, the loaders of the page's layouts run again too, not only the page's, with React Router's `shouldRevalidate` defaults. A form submit gets the page and its layouts in the action's answer. A `useFetcher()` submit loads the page's loaders again in one more request, and `fetcher.state` is `loading` until the page shows the new data.

**Breaking:** a layout loader now runs after each successful action of a page below it. An action that answers a 4xx or 5xx with `data()` still renders only the page. A layout loader that must not run again, for example because it is costly, now runs once more for each submit.
