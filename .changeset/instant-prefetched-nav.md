---
"@ngrok/ebi": patch
---

A prefetched navigation now shows its page in the click's own task. When a pointer rests on a link, the router renders the prefetched page hidden, in an `<Activity>` at the outlet where it leaves the page on screen, and the click shows it with an urgent update. Before, React rendered the page after the browser's next frame. The router keeps one hidden page, from the latest intent only, and a navigation drops it. The click keeps its transition when the hidden render suspended, as on a `lazy` child or a query, and while a Suspense boundary on the page has not hydrated.
