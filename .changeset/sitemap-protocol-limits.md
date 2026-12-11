---
"@ngrok/ebi": minor
---

`sitemap()` and `sitemapIndex()` check more of the sitemaps protocol, and `exclude` matches each spelling of a URL.

Breaking: these cases built before and now throw. A throw stops the build of a prerendered sitemap, and a sitemap with no `prerender` answers its request with a 500.

- A sitemap or an index with no URL throws `EBI_SITEMAP_EMPTY`. The schema needs one or more. Add an entry, or remove the route until the site has a URL to list.
- A file of more than 50 MiB throws `EBI_SITEMAP_LIMIT`, also with fewer than 50,000 URLs.
- A URL of more than 2,048 characters, or a path with a C1 control character, throws `EBI_SITEMAP_PATH`.
- A `Date` outside the years 0001 to 9999 and the year `0000` throw `EBI_SITEMAP_LASTMOD`.

Fixes:

- `exclude` reads `/caf%c3%a9` as `/caf%C3%A9`, and `/%7Eana` as `/~ana`, so it takes out each spelling of a URL. The list keeps each escape as the app spelled it, because the router matches a static path by its spelling.
- A path keeps a space at its end (`/label%20`), a `%` that starts no escape becomes `%25`, and a query or fragment character that RFC 3986 has no place for, such as the `[` of `?tag[]=a`, is percent-encoded. The sitemap schema refused the old output.
- A date before the year 100, such as `0096-02-29`, is valid.
- The read of `entries`, and of an index's `sitemaps`, stops at 50,001 URLs, so a later error does not replace `EBI_SITEMAP_LIMIT`.
- The fix of `EBI_SITEMAP_LIMIT` says what to do with an index that is too large.
