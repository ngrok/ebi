---
"@ngrok/ebi": patch
---

The router now loads the routes' `prefetch` chunks at most 200 ms after hydration. Before, it waited for an idle callback with no timeout. Chromium runs an idle callback after a frame, so on a page that drew nothing more after hydration the chunks never loaded, and the first click with no hover had to load its chunk before its data request.
