---
"@ngrok/ebi": patch
---

A PPR shell now holds no title, `<meta>`, or link of `meta` but a stylesheet link. Each request writes its own tags into the `<head>` of the shell. Before, the shell held the tags of the build:

- A request whose `meta` returned other tags than the build's got a full render with no shell. It now keeps its shell.
- A prerendered route with params could not put a param or the pathname in a tag, such as a canonical link: the build stopped with `EBI_PRERENDER_PARAMS_LOADER`. It now builds, and each URL gets its own tags.
- A prerendered server page with `prefetch` queries rendered its own tags in `<body>`, or in no HTML when a query missed its budget. Its tags are now in `<head>` for a crawler and for a visitor with no JavaScript.

A stylesheet link, a link with no `href`, an `itemProp` tag, and a JSON-LD entry stay in the page. A request with others than the build's still gets a full render. A request with a tag whose value is an object gets a full render too.
