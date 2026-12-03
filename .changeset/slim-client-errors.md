---
"@ngrok/ebi": minor
---

Keep the error catalog out of the browser bundle. The browser no longer loads the cause and the fix of every error code, so the app fixture's first-load JavaScript drops from 91.5 to 90.0 KB gzip.

In the server entries, the CLI, and the build, an `EbiError` message does not change. Other code that runs before them, such as a Node script that imports `@ngrok/ebi` alone, gets the browser message. In the browser, the message carries the code and its detail, and says to run `ebi explain <code>`. The dev overlay and the default dev error page still show the cause and the fix.

`EbiError.fix` is now `string | undefined`: it is `undefined` in the browser. Before: `const fix: string = error.fix`. After: `const fix = error.fix ?? errors[error.code].fix`, with `errors` imported from `@ngrok/ebi` where the bytes do not matter.
