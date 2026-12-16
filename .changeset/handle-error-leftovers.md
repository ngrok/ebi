---
"@ngrok/ebi": patch
---

`handleError` fixes. A routes file with a `handleError` in another scope, such as a function parameter or a `catch` binding, now builds; before, it stopped with `EBI_HANDLE_ERROR_FORM`. When a page's `ErrorBoundary` throws the error of the component it replaces, the host now gets that error once, not also as a framework error. A component that throws `undefined` while it renders now reaches `handleError` and the host's framework errors. In dev, a thrown object with no prototype now shows on the error page instead of a second error.
