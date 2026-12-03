---
"@ngrok/ebi": patch
---

`vite dev` now works with `@ngrok/mantle`. The `ebi` plugin keeps mantle out of the browser's dependency prebundle, so a server layout and a client component share one copy of mantle's contexts. Before, a page that rendered mantle's `ThemeProvider` in a server layout and called `useTheme` in a client component failed in development.
