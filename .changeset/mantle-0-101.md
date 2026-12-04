---
"create-ebi": patch
"@ngrok/ebi": patch
---

The `create-ebi` templates now pin `@ngrok/mantle` 0.101.0 and `@ngrok/mantle-vite-plugins` 1.4.0. Mantle 0.101.0 removes `useInitialHtmlThemeProps`, so the root layout now renders `<html>` itself with `getInitialHtmlThemeProps`, and the templates no longer have the client `app/document.tsx`. With 0.101.0, a server component can also render mantle's `<Label>`. The mantle guide no longer shows the client `Document` workaround.
