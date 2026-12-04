---
"@ngrok/ebi": patch
---

A partial prerender of a server route with params now resumes its shell. Before, when the dynamic hole was inside the page, the server logged "Couldn't find all resumable slots", and the browser reported React error 419 and rendered the hole itself.
