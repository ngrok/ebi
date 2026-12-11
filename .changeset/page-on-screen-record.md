---
"@ngrok/ebi": patch
---

The router now keeps the page on screen as one value. When a blocker, a back, or a fragment link ends a navigation, the router restores each part of that page from that value.

One behavior changes. A navigation that pushes a second entry for the URL on screen can wait for its page. If the page on screen renders again during that wait, it no longer scrolls for that navigation, and its scroll offset stays with its own history entry. The scroll occurs when the new page shows.
