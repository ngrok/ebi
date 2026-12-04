---
"@ngrok/ebi": patch
---

Replace the router's segment cache with segment owners. Back and forward show the page that the history entry left, with no request. An intent prefetch gives its page only to the click that follows it, for up to 30 seconds. A navigation to a server page fetches the page again, and keeps the layouts on screen. After an action, back fetches the page again, so it shows the new data. A new intent prefetch stops the request of the prefetch before it. Before, a server page's payload stayed in memory for 30 seconds, and the router had no limit on old pages.
