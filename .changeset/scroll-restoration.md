---
"@ngrok/ebi": patch
---

The client router now restores scroll as a browser does for documents:

- Back and forward restore the offset of the page, also when the router must fetch the page again, such as after an action. Before, such a page opened at the top.
- A link to a fragment of another page, such as `/pricing#plans`, opens the page at the fragment's element. Before, it opened at the top.
- Back and forward between fragments of one page restore the offset of each visit, also two visits to one fragment.
- Back after a reload restores the offset of the page before it. The offsets go to session storage when the page hides.
- A fragment or an offset that a PPR hole renders gets its scroll when the hole fills, unless the visitor scrolls first.
- The router scrolls after it commits the page, before the browser paints it, with no smooth-scroll animation. Before, a navigation that waited for its page scrolled the old page to the top first.

A reload and a return from another document keep the browser's own restoration.
