---
"@ngrok/ebi": patch
---

`sitemap()` and `sitemapIndex()` from `@ngrok/ebi/server` write a sitemap and a sitemap index from a resource route. The default list is each page with `prerender: true` and no params, so a page behind a sign-in is never in it. `entries` adds the other URLs, and `exclude` takes paths out. With `prerender: true` on the route, the build writes the file. A relative origin, a path with no leading `/`, a `lastmod` that is not a date, and more than 50,000 URLs stop the build with an `EBI_SITEMAP_*` code.
