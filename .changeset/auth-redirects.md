---
"@ngrok/ebi": patch
---

The client router now handles an ended session as frontend's dashboard answers it:

- A navigation, a PPR hole fill, or an action that gets a 401 does a document load of its target. Before, an action that got a 401 failed with no page change.
- Payload and segment fetches do not follow a redirect, and the HTTP cache keeps none. A navigation that gets a redirect does a document load. An action that gets a redirect sends the form again as a document request, so the browser follows it, as with no JavaScript.
- A prefetch keeps no 401 or redirect, and follows neither. A click does not take a redirect from another page's request.
- A loader or action redirect to another origin, such as a login page, goes to `location.assign()`. Before, the router loaded that URL's path as one of its own routes. A redirect to a URL that is not `http:` or `https:` throws.

An action that gets another answer with no RSC payload, such as a 403 or a 413, still reports the error and stays on the page.
