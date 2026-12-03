---
"@ngrok/ebi": patch
---

Put the code that the root layout's client components need into one `root` chunk. Each page loads the root layout, so the chunk adds no bytes to any page, and the bundler no longer splits each shared module into a request of its own. The group applies when the routes file's default export is one top-level `layout()`.
