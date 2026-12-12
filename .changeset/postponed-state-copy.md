---
"@ngrok/ebi": patch
---

A document of a PPR shell uses less server CPU. The server read the shell's state from JSON text for each request (9 µs for the app fixture's list page). The build's manifest now holds the state as a value, and each request copies it (3 µs). An inline script with no `<` in its text, such as the script of a page's query data, also skips two scans of that text (1.3 µs for 3.5 KB).
