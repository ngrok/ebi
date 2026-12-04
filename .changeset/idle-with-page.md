---
"@ngrok/ebi": patch
---

`useNavigation()` reads `idle` in the render that shows the next page, as React Router does. Before, it read `loading` in that render and `idle` one urgent render later. So a page that reads its data only when the state is `idle` showed its `loading` branch, then the nearest Suspense fallback in place of the old page (#98). Now that page suspends in the navigation's transition, and the old page stays until the data is ready.
