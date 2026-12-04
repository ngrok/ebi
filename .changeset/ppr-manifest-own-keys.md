---
"@ngrok/ebi": patch
---

A server page whose route id is the name of an `Object.prototype` member, such as `constructor` or `toString`, now renders. Before, each GET of the page answered 500: the server read the page's partial prerender (PPR) shell by its id and got the inherited member in place of a shell.
