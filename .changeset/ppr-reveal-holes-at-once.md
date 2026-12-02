---
"@ngrok/ebi": patch
---

Show the first holes of a partial prerender as soon as their data arrives. React held each streamed boundary until 300 ms after the shell painted, so a hole with the page's largest content added up to 300 ms to LCP. On the app fixture, desktop LCP drops from 324 ms to 72 ms. Later holes still reveal in React's 300 ms batches.
