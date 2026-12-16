---
"@ngrok/ebi": patch
---

The route announcer reads out a page only once it stays. A PPR page waits until its holes fill, so a hole that redirects, fails, or sets the title no longer reads out the shell's title first. A route that its error boundary replaces in the browser reads out the title that remains, not the failed route's. Back to a page that was not read out, such as from a shell whose holes did not fill, reads it out. The `<h1>` fallback uses the heading's `aria-label`, and ignores a label or a heading of only spaces.
