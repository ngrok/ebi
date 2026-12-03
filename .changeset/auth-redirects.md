---
"@ngrok/ebi": patch
---

The client router now does a document load when the server sends no RSC payload for an action, such as a 401 after the session ends. It no longer follows a redirect inside a payload fetch. A loader or action redirect to another origin, such as a login page, now goes to `location.assign()`. Before, the router tried to load the path of that URL as one of its own routes.
