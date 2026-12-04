---
"@ngrok/ebi": patch
---

A second `vite build` in one Node process now prerenders its own route table. Before, Node returned the first build's server module from its cache, so the second build prerendered and checked the first build's routes. The build now runs the prerender in a worker thread, which has its own module cache.
