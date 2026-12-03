---
"@ngrok/ebi": patch
---

Keep the error catalog out of the browser bundle. The browser no longer loads the cause and the fix of every error code, so the app fixture's first-load JavaScript drops from 91.5 to 90.0 KB gzip.

On the server, in the CLI, and in the build, an `EbiError` message does not change. In the browser, the message carries the code and its detail, and says to run `ebi explain <code>`. The dev overlay still shows the cause and the fix.

`EbiError.fix` is now `string | undefined`: it is `undefined` in the browser. Before: `const fix: string = error.fix`. After: `const fix = error.fix ?? errors[error.code].fix`, with `errors` imported from `@ngrok/ebi` where the bytes do not matter.
