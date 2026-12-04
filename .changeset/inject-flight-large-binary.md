---
"@ngrok/ebi": patch
---

A document whose server component passes a large binary value to a client component, such as a `Uint8Array` of 300 KB, now loads. Before, the server threw `RangeError: Maximum call stack size exceeded` after it sent the status, so the response ended before the page was complete.
