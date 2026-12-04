---
"@ngrok/ebi": patch
---

`routeManifest`, `ebi routes --json`, and the `ebi mcp` route list now name the splat of a path, such as `/docs/*`, as the param `*`. Before, they left the `*` out of the params of a splat route, while `ebi match` and the page gave it the param `*`. A layout now has no params in the manifest, also when its definition has a `path`: the router reads no path of a layout.
