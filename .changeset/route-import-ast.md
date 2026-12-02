---
"@ngrok/ebi": patch
---

Fix the routes file rewrite for an import path that holds `)`, such as `routes/_void(0)/x.tsx`. The Vite plugin now reads the routes file as a syntax tree.
