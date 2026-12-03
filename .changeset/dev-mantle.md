---
"@ngrok/ebi": patch
---

`vite dev` now works with packages that ship client components inside their files, such as `@ngrok/mantle`. The `ebi` plugin finds each dependency of the app with a `"use client"` file and keeps it out of the browser's dependency prebundle, so a server layout and a client component share one copy of the package and its contexts. The bare imports of those files, such as a CommonJS module that mantle's DataTable needs, stay in the prebundle. The plugin keeps the scan's result in `node_modules/.vite`. Before, a page that rendered mantle's `ThemeProvider` in a server layout and called `useTheme` in a client component failed in development.
