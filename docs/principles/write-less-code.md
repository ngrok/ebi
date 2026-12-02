# Write less code

Solve the task with the smallest change that meets it. Every line you add is a line someone must read, test, and keep.

**Why:** Code costs more to keep than to write. Each export, route option, and hook is public API. In `0.x`, the removal of one is a `minor` release that each app must handle. Each line of client code is also a byte that a visitor downloads.

**Applies to:** code, prose.

**Signs you missed it:**

- An option, a mode, or a hook that only the change itself uses.
- A new export that no README section, test, or app needs yet.
- A comment or a README paragraph that restates the code beside it.
- A guard, a retry, or a lock for a race or an attack that nobody can name a concrete failure for.

**In this repo:**

- `src/core` has no dependencies. Keep it that way.
- Each export of `src/client` can go into the client bundle of each page. See [ship no unused JavaScript](./ship-no-unused-js.md).
- Before you add complexity for an unlikely race or security edge case, give the person who asked for the change the concrete failure, its likelihood, and the cost. Add it only when they agree.

**Enforced by:** review. A test pins the export names of each entry, so a new export fails until its author adds it to the list.
