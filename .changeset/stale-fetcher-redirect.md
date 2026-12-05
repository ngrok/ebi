---
"@ngrok/ebi": patch
---

A `useFetcher()` redirect no longer leaves a page that the visitor went to during the fetcher's POST. Before, it skipped that page's blocker and dropped its unsaved draft. Now the page stays, and its loaders run again, because the action ran.
