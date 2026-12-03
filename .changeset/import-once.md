---
"@ngrok/ebi": patch
---

A production server now imports each route module and the HTML renderer one time, not on each request. A repeat `import()` resolved the module again in Node's loader. A server route request uses about 7% less CPU.
