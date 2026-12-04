---
"@ngrok/ebi": patch
---

At build time, the calls of `dynamic()` no longer wait on one shared promise. That promise kept each server component of a build that waited for `dynamic()` in memory, with what it held, until the build ended.
