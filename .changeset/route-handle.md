---
"@ngrok/ebi": patch
---

`useMatches()` now returns each route's `handle`. Before, `handle` was always `undefined`. A client route's `handle` comes from its module. A server route or layout must export `handle` from a `"use client"` module, so the server sends it as a client reference. Server code cannot read `handle`.

A server route module whose `handle` is not from a `"use client"` module now stops `vite build` with `EBI_HANDLE_NOT_CLIENT`, also for a route that is not prerendered. In `vite dev`, the error opens the overlay.

To migrate, for each server route `app/<name>.tsx` that exports `handle`, move the export into a new file `app/<name>.handle.tsx` that starts with `"use client"`, and export it again from the route module:

```tsx
// Before: app/users.tsx
export const handle = { breadcrumb: () => <Link to="/users">Users</Link> };

// After: app/users.handle.tsx
"use client";
export const handle = { breadcrumb: () => <Link to="/users">Users</Link> };

// After: app/users.tsx
export { handle } from "./users.handle.tsx";
```
