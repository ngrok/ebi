---
"@ngrok/ebi": patch
---

A document of a PPR shell that takes its layouts from the build now starts the HTML render of its holes when the document's queries settle, not before. This applies only when each hole of the shell is a segment that waits for its queries, which the build records for each shell. Only that render waits. The prelude, each loader, each `meta`, and each query start as before, and such a document renders no Flight for the request. Each segment that reads a query waited for all the queries already, so no page shows its data later, and the prelude leaves about 0.4 ms sooner. Under load, the server uses about 15% less CPU for each such document and about 36 MB less memory at the peak: V8 no longer moves what the early render held across the wait to its old space. A shell with another hole, such as a Suspense boundary of a layout that reads data of its own, renders at once, as before, so that data does not start late.
