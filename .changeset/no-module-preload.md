---
"@ngrok/ebi": patch
---

Turn off Vite's module preload in the client build. The HTML already preloads the modules of the page, and intent prefetch loads the modules of a route. The browser no longer loads Vite's preload helper, and no dynamic import runs it at boot.
