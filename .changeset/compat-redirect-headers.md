---
"@ngrok/ebi": patch
---

`redirect` and `redirectDocument` from the `react-router` compat module now keep the headers of their `init`, as React Router's do. Before, `redirect("/account", { headers: { "Set-Cookie": cookie } })` sent the redirect with no cookie, so a login or a logout that an app shares with React Router did not change the session.
