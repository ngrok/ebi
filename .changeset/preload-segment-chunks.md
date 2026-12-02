---
"@ngrok/ebi": patch
---

Load a page's client chunks beside its segment on a cold navigation. The build writes `/_ebi/preload.json`, which maps each route to the client chunks that its prerendered segments import, with each chunk URL written once. The router fetches it after the page loads, and preloads a route's chunks when it fetches the route's segment, so a cold navigation takes one round trip, not two.
