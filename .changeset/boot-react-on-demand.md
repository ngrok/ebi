---
"@ngrok/ebi": minor
---

A page loads React only when it needs it. Each page now loads a runtime of about 1.4 KB gzip. The server records what each page needs while it renders:

- A page with an event handler, a callback ref, a function `action`, or an app effect boots React at load, as before. Its head keeps the module preloads.
- A page whose only effects are TanStack Query's, such as a page that runs a query while it renders, boots React when the tab gets focus, becomes visible, or comes back online.
- A page that reads an external store with `useSyncExternalStore`, such as a stored theme, boots React when the browser is idle after load. Then the store's value replaces the server's.
- Each other page never loads React.

Until React boots, the runtime navigates by swapping in the server's HTML for the target page. A hover prefetches that page, and the click uses it with no request. Back and forward show the kept page with no request. A link to a fragment of the page on show only scrolls, and back and forward over it make no request. A swap puts the new page's attributes on `<html>`, such as a theme class, and runs its inline head scripts again with the live CSP nonce. A page whose head script the live CSP does not allow loads as a document. A link to a resource route always loads as a document, and a hover does not prefetch it. A navigation that the runtime makes sends one request with no custom header, in place of the segment requests. A static page comes from the host, at its own URL. Each other page comes from `/_ebi/rsc?path=…&document`, which auth middleware already answers as data, so a session that ended gets the 401 or the redirect that it gets for a page load. The build writes the list of static pages to one file in its asset directory. Each page's head gives its URL in `<meta name="ebi-static">`, and the runtime fetches it once after load, so the HTTP cache serves it after that. In `vite dev`, each page boots React, so HMR keeps client state.

When the browser is idle after a document load, the runtime prefetches the static pages that the viewport links to: at most 10 pages and 50 KB per page load. It skips them under Save-Data, on 2G, under `prefers-reduced-data`, and in a hidden tab. A press of a mouse or pen on a link starts its fetch, and the click commits it; a press with no click aborts it. Each prefetch sends `Purpose: prefetch`, and a navigation drops the prefetches that it does not use.

While the runtime fetches a page, the link that started it has `data-pending` and `aria-busy="true"`. The runtime removes `aria-busy` only when it added it. mantle styles `[data-pending]`. The head of each page that does not boot at load preloads the runtime, so a click soon after the page loads does not wait for the end of the body.
