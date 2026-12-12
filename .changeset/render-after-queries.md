---
"@ngrok/ebi": patch
---

A document of a PPR shell that takes its layouts from the build now starts the render of its holes when the document's queries settle, not before. Each segment that reads a query waited for all the queries already, so no page shows its data later, and the prelude leaves about 0.4 ms sooner. Under load, the server uses about 15% less CPU for each such document and about 36 MB less memory at the peak: V8 no longer moves what the early render held across the wait to its old space. One behavior changes: a Suspense boundary in a layout above the first route that declares queries, when it waits for data of its own, now starts that wait after the queries, at most one query budget (300 ms by default) later.
