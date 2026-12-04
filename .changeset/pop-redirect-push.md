---
"@ngrok/ebi": patch
---

Match React Router on back and forward. A loader redirect on back or forward now pushes its target after the entry that the visitor went to, so forward does not reopen a page that the redirect left. Before, it replaced that entry. Back to a page that showed an action's result, such as a validation error, now loads the page again with no action data, as in React Router. Before, back showed the old result.
