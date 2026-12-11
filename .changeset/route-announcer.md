---
"@ngrok/ebi": minor
---

A client navigation now does for a screen reader and the keyboard what a document load does. When a new pathname commits, the router reads out the page's `<title>` from a hidden live region (else its first `<h1>`, else its pathname). A navigation that opens the page at the top moves the focus to the top too, so the next Tab goes to the first stop, such as a skip link. `preventScrollReset` keeps the focus with the offset. A search-only or fragment-only change, a blocked navigation, and a document load read out nothing. The router adds the empty region after the page hydrates, so a screen reader reads its first text.
