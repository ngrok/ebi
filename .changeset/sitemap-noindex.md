---
"@ngrok/ebi": patch
---

A prerendered `sitemap()` leaves out each prerendered page that came out with `noindex`, from its winning `robots` tag or its `X-Robots-Tag` header, so an app no longer has to `exclude` those pages by hand. The build now writes prerendered resource files after it renders the pages. The site fixture's build time does not change (median 3,929 → 3,921 ms over 5 builds).
