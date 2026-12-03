---
"@ngrok/ebi": minor
---

Refuse an action `POST` whose `Origin` is not the request's origin (scheme, host, and port), with a 403 and `EBI_ACTION_ORIGIN`, before the action runs. Add `ebi({ allowedActionOrigins })` for the public hosts behind a proxy that changes the host. A `POST` with no `Origin`, such as one from `curl`, no longer runs an action. An entry of `allowedActionOrigins` that is not a host, such as `https://example.com`, throws `EBI_ACTION_ORIGIN_ENTRY` when Vite loads the config.
