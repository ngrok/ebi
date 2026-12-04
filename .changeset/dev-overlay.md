---
"@ngrok/ebi": patch
---

In development, an error now opens Vite's error overlay. For an `EbiError`, the overlay shows the code, the cause, the fix, and the `ebi explain` command. A request that fails with no route boundary gets a 500 page that states the error as text, and the page reloads after the next save. The dev server also loads React's server code as soon as it listens, so a page opened 2 s after the start loads in about 220 ms on `app-server start`.
