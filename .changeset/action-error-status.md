---
"@ngrok/ebi": patch
---

A router or fetcher submit whose action throws now answers with the error's status, such as 403 or 500, as a document POST and React Router do. Before, it answered 200 and put the status only in the page's error. The router tells a 401 from ebi apart from another 401 by its `content-type`: a 401 with ebi's payload type renders, such as an action's own 401 in its boundary, and any other 401, such as auth middleware's, still loads the document. A loader that returns `data(value, { status: 401 })` now renders on a client navigation, as on a document load, in place of a document load.
