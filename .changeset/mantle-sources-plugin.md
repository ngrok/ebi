---
"create-ebi": patch
"@ngrok/ebi": patch
---

The `create-ebi` templates now use `mantleSourcesPlugin` in place of `mantleThemePrunePlugin`. In `vite build`, it keeps only the mantle classes that the server and client components reach. On ebi's mantle test app, the CSS goes from 42.4 KB to 13.0 KB gzip, and the pages look the same. The mantle guide no longer says to leave the plugin out.
