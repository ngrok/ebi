---
"@ngrok/ebi": minor
---

The app-server adapter now gives each error that ebi catches to `reportFrameworkError`, so app-server's `errors()` sink gets it with `source: "framework"` when it comes. This includes a navigation payload that carries an error and answers 200, and a PPR hole that fails after the shell goes out.

This needs `@ngrok/app-server` 0.7.0 or later, which removed `frameworkErrors`: the peer range goes from `^0.5.4` to `^0.7.0`. With an older app-server, the sink gets no framework error from ebi.
