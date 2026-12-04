---
"@ngrok/ebi": patch
---

`Link` and `navigate()` take `preventScrollReset`, as in React Router. The navigation then keeps the scroll offset instead of going to the top, such as for a tab or a filter. A fragment that the next page shows still wins, as in React Router, and a redirect keeps the offset too. Back and forward still restore the offset of each page. The compat `Link` now applies `preventScrollReset`; before, it ignored it.
