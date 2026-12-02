# Subtract before you add

Before you add a rule, an option, a hook, or a layer, look for one to remove. A change that deletes the cause of a problem beats a change that adds a guard around it.

**Why:** Additions stack up, and each one must justify its place every time someone reads it. A rule that nobody follows is a bug in the rule.

**Applies to:** code, prose.

**Signs you missed it:**

- A new option that turns off behavior that a removal would end.
- A hook that undoes the work of another hook, such as one that drops a cache entry that the router just wrote.
- A client component that only passes props to a server component's output.
- A doc rule added beside an older rule that says the same thing.

**In this repo:** site mode starts with no client router. A route adds client code only when it needs it, so there is no client code to turn off. Prefer a route that asks for less to a new on and off option.

**Enforced by:** review.
