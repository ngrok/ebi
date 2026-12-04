---
"@ngrok/ebi": minor
---

`vite build` and `vite dev` now check the route table, as `ebi routes` does. A table that breaks a rule stops the build with its error code, and in development each request answers with it: `EBI_ROUTE_DUPLICATE_ID`, `EBI_ROUTE_NO_MODULE`, `EBI_ROUTE_BOTH_MODULES`, `EBI_LAYOUT_CLIENT`, `EBI_RESOURCE_CLIENT`, or `EBI_RESOURCE_PAGE_CONFLICT`. Before, such a table built, and the error showed on a request or not at all. A layout with no `server` module is now `EBI_ROUTE_NO_MODULE` in the check too. Before, each request under such a layout answered 500.

This is a new build error. If the build of an app stops with one of these codes, run `ebi explain <code>` and fix the route in `routes.ts`.
