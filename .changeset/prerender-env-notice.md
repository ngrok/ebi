---
"@ngrok/ebi": patch
---

The build now prints a notice for each prerendered route that reads a value from the app's `.env` files, with the keys: in its module, its loader, a component, `meta`, `headers`, or a resource. The prerendered page keeps the build's value, so a shell promoted from stage to production carries stage's values. A value that the build's environment sets is not reported. A value that ebi loaded from a `.env` file on an earlier build in the same process, such as after a dev server restart, now counts as a `.env` value, not as the environment's, and an edit to a `.env` file takes effect on the next load in that process.
