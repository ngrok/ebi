---
"create-ebi": patch
"@ngrok/ebi": patch
---

The `create-ebi` templates now pin `@ngrok/mantle` 0.102.0 and `@ngrok/mantle-vite-plugins` 1.4.1. Mantle 0.101.0 removed `useInitialHtmlThemeProps`, so the root layout now renders `<html>` itself with `getInitialHtmlThemeProps`, and the templates no longer have the client `app/document.tsx`. With 0.102.0, a server component can also render mantle's `<Label>`, and `vite dev` no longer fails when a server layout imports mantle's `Toaster`. The mantle guide no longer shows the client `Document` workaround.
