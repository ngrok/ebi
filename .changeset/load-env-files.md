---
"@ngrok/ebi": patch
---

Load the app's `.env` files into `process.env` for the build, as React Router does. A prerendered page now gets the values that a loader reads from `process.env`. A value that the environment already sets wins.
