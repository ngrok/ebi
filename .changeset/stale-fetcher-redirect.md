---
"@ngrok/ebi": patch
---

A `useFetcher()` redirect no longer leaves a page that the visitor went to during the fetcher's POST, also when the redirect is a plain HTTP redirect from middleware, and also when the fetcher submitted on a page that a navigation was leaving. Before, it skipped that page's blocker and dropped its unsaved draft. Now the page stays, and its loaders run again when the action can have run.
