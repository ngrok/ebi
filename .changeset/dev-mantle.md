---
"@ngrok/ebi": patch
---

`vite dev` now works with `@ngrok/mantle`. When the app installs mantle, the `ebi` plugin keeps it out of the browser's dependency prebundle, so a server layout and a client component share one copy of mantle's contexts. Two of mantle's dependencies stay in the prebundle: a CommonJS module that mantle's DataTable needs, and phosphor's `IconBase`, so mantle's icons read the app's `IconContext`. Before, a page that rendered mantle's `ThemeProvider` in a server layout and called `useTheme` in a client component failed in development.
