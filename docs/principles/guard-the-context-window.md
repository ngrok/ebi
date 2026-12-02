# Guard the context window

Load only what the task needs, and keep each always-loaded file small. Link to a rule; do not copy it into the router.

**Why:** Every byte that an agent loads before the first edit competes with the task. Some harnesses also cut long files, so a large ruleset loses rules with no sign.

**Applies to:** code, prose.

**Signs you missed it:**

- A rule copied into `AGENTS.md` that another file owns.
- A fact that a command can answer, such as a version, a dependency list, or the route list that `src/cli` prints.
- A README section copied into an agent doc instead of a link to it.
- CLI output that an agent must read in full to find one field.

**In this repo:** [AGENTS.md § Route by task](../../AGENTS.md#route-by-task). The CLI in `src/cli` prints the route manifest as JSON, so an agent asks for the route that it needs and does not read the route files.

**Enforced by:** review.
