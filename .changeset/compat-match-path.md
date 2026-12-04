---
"@ngrok/ebi": minor
---

`matchPath` from `@ngrok/ebi/react-router` now gives React Router's result. It matches case-insensitively unless the pattern sets `caseSensitive: true`, reads `end`, and returns `pathnameBase` and the pattern as an object. Before, it matched case-sensitively and returned the pattern as a string. Code that reads `match.pattern` as a string must read `match.pattern.path`. `matchPath` from `@ngrok/ebi` does not change.

The declarations of `@ngrok/ebi/react-router` now import their types from `react-router`, an optional peer dependency. A project that type-checks dependencies (`skipLibCheck: false`) and imports anything from `@ngrok/ebi/react-router` must install `react-router`. Do not map `react-router` to `@ngrok/ebi/react-router` in `tsconfig.json` `paths`; alias it only in Vite.
