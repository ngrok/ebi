---
"@ngrok/ebi": patch
---

Add `key: "page"` to `layout()`. A layout with it gets one payload for each page URL, so a loader that reads `url` or `search` shows the right data after a client navigation. A shared layout whose loader reads `url` or `search` now throws `EBI_LAYOUT_READS_URL`, so the build fails instead of sending stale data.
