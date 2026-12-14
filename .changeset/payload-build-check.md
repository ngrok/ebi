---
"@ngrok/ebi": patch
---

A client navigation now loads the page as a document when its payload request reaches another build or another app. Each payload request names the tab's build, and a server of another build, such as after a deploy, or of another ebi app on the same origin answers 409 with no payload. Before, that server rendered the page with its own routes and chunks, which the tab could not show. Two apps can now share an origin: give each its own `build.assetsDir`.
