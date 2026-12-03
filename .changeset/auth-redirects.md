---
"@ngrok/ebi": patch
---

The client router now handles an ended session as frontend's dashboard answers it:

- A navigation, a PPR hole fill, or an action that gets a 401 does a document load of its target. Before, an action that got a 401 failed with no page change.
- Payload and segment fetches do not follow an HTTP redirect, such as from auth middleware. A navigation or an action that gets one does a document load of its target, so the browser follows it. The action is not sent again, because the redirect does not show that it did not run.
- A prefetch keeps no 401 or redirect, and follows neither. This includes `redirectDocument`, which before left the page on a hover. A click does not join another page's request for a shared layout.
- A loader or action redirect to another origin, such as a login page, goes to `location.assign()`. Before, the router loaded that URL's path as one of its own routes. A redirect to a URL that is not `http:` or `https:` throws.
- A form that posts to a resource route submits with no enhancement, and a submit button's `formaction` sets the target. `useFetcher` handles a 401 as a form does.

An action that gets another answer with no RSC payload, such as a 403 or a 413, still reports the error and stays on the page.
