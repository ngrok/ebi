---
"@ngrok/ebi": patch
---

The router now keeps the page on screen as one value. When a blocker, a back, or a fragment link ends a navigation, the router restores each part of that page from that value.

Back to a page that showed an action's result now loads the page again in one more case. Before, when a back ended a navigation whose page did not show yet, the next link kept the page on screen for its history entry. Back to that entry then showed the action's result again, with data from before the action.

One more behavior changes. A navigation that pushes a second entry for the URL on screen can wait for its page. If the page on screen renders again during that wait, it no longer scrolls for that navigation, and its scroll offset stays with its own history entry. The scroll occurs when the new page shows.
