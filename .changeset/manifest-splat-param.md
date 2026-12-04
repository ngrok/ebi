---
"@ngrok/ebi": patch
---

`routeManifest`, `ebi routes --json`, and the `ebi mcp` route list now name the splat of a path, such as `/docs/*`, as the param `*`. Before, they gave a splat route no params, while `ebi match` and the page gave it the param `*`.
