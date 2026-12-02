---
"@ngrok/ebi": patch
---

Show a prefetched page in the same frame as the click. When the router has every segment, every client route module, and the data of each declared query, it now renders the navigation at once instead of in a transition. A transition waited for the frame after the click, so a prefetched navigation on the app fixture drops from 16 ms to 5 ms on desktop. A page that can still suspend keeps the transition, so the old page stays on screen until the new one is ready.
