---
"@ngrok/ebi": patch
---

At build time, `dynamic()` now returns a new promise for each call. Before, each call returned one promise of the module, so each server component of a build that waited for `dynamic()` stayed in memory, with what it held, until the build ended.
