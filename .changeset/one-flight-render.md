---
"@ngrok/ebi": patch
---

A document with no PPR shell now renders its Flight payload one time, not two. Before, the server started a second Flight render that no one read. A server route document uses about 11% less CPU.
