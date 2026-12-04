---
"@ngrok/ebi": patch
---

Give a page action a POST body that is not a form, such as JSON or protobuf. Before, ebi parsed each POST body as form data before the action ran, so such a POST answered 500. Now ebi parses only a `application/x-www-form-urlencoded` or `multipart/form-data` body. For another body, `formData` is empty, and the action reads the body from `request`.
