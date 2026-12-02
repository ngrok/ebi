---
"@ngrok/ebi": patch
---

Add the React Router hooks that real ngrok route modules use: `useFetcher`, `useMatches`, `useRouteLoaderData`, `useParams`, `Navigate`, and `redirectDocument`. Each segment of a payload now carries its loader data. A segment file name for a long key now stays under the file system limit: the name keeps a readable prefix and adds a hash of the key.
