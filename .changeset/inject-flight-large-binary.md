---
"@ngrok/ebi": patch
---

A document whose server component passes a large binary value to a client component, such as a `Uint8Array` of 300 KB, now loads. Before, the server threw `RangeError: Maximum call stack size exceeded` after it sent the status, so the response ended before the page was complete. A binary chunk that follows a chunk that ends inside a UTF-8 character now keeps the bytes of that character. Before, the browser got the Flight data with those bytes left out.
