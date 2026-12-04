---
"@ngrok/ebi": patch
---

Add `ebi({ query: { client } })`: a path to a module whose default export makes the app's own `QueryClient`. The router calls it once in the browser and once for each server request, in place of its own client, and uses its options as they are. Before, the router always made its own client, so an app that needed its own options rendered a second client, and its pages fetched each prefetched query again. A path that names no file stops the build with `EBI_QUERY_CLIENT`. In dev, an app client with a default `staleTime` of 0 logs one warning, because a prefetched query that inherits it fetches again on mount.
