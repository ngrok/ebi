# @ngrok/ebi agent guide

A React Server Components framework on Vite for sites and apps. It gives partial prerendering, near-zero client JavaScript, prefetched navigations with no request, loaders and actions with no-JS forms, and TanStack Query built in. One package at the repo root, published to npm with changesets.

This file follows the [AGENTS.md standard](https://agents.md) and is canonical for every harness. `CLAUDE.md` is a symlink to it; edit `AGENTS.md` only. Every task loads this file, so it holds only what every task needs. [Guard the context window](./docs/principles/guard-the-context-window.md) before you add to it.

## North star

Each change meets all nine goals, at all times, for humans and agents alike. They are not negotiable, and they have no order. [docs/north-star.md](./docs/north-star.md) says what each goal means, which principles serve it, and what to do when two goals pull apart.

- **Correct:** right in the rsc, ssr, and client environments, in development and production, with and without JavaScript. Never trade it.
- **Least surprising:** safe defaults, one way for each job, the same behavior in site mode and app mode, and no change in behavior without a word in the changeset.
- **Fast:** a prefetched navigation makes no request, and a page ships only the JavaScript it runs. Measure against React Router 8.
- **Delightful:** for the visitor, the app developer, and the agent that reads the errors and the docs.
- **Typesafe:** a route path, its params, its search params, its loader data, and its action result are typed from the route table, with no cast at the call site.
- **Rich and featureful:** an app does each routing and data job that React Router 8, TanStack Start, or Next.js does, without code of its own around ebi.
- **Far ahead of the competition:** on each measured number and each row of the parity matrix, ebi leads or the PR says why not.
- **Clean:** the smallest change that reads in one pass.
- **Efficient and lightweight:** a small runtime, few dependencies, few bytes, little memory, a short build, and a small context window.

Do a north-star pass before you finish: for each goal, one line on how the change meets it. A goal that a change fails is a blocking finding in review.

## Route by task

Read the files for your task before the first edit. Work is incomplete until you check your diff against them.

- **Any code:** [Rules](#rules).
- **`src/core`:** it runs in each environment and in the CLI, so it imports nothing. Apply [pure core, effects at the edges](./docs/principles/pure-core-effects-at-the-edges.md). Lint enforces the imports.
- **`src/client` (the router):** apply [add no round trips to a navigation](./docs/principles/zero-round-trip-navigation.md) and [ship no unused JavaScript](./docs/principles/ship-no-unused-js.md). Also run `pnpm run build` and `pnpm run test:fixtures`.
- **`src/server` (rsc and ssr entries, the prerender):** apply [stream, don't buffer](./docs/principles/stream-dont-buffer.md). Also run `pnpm run build` and `pnpm run test:fixtures`.
- **`src/vite`:** apply [stay close to Vite](./docs/principles/stay-close-to-vite.md) and [one pipeline for development and production](./docs/principles/one-pipeline.md).
- **An error:** add its code, cause, and fix to `src/core/errors.ts`. Throw `EbiError`. A code never changes its meaning. Apply [agent first](./docs/principles/agent-first.md).
- **An export, an option, or a default:** update the README section and the [guide](./docs/guide/README.md) page that document it. `test/docs.test.ts` fails when a doc imports a name that the package does not export, or names a code that the catalog does not have. Apply [experience first](./docs/principles/experience-first.md).
- **A custom lint rule:** `scripts/oxlint-rules/`, one file for each rule, with tests in `scripts/oxlint-plugin-ebi.test.ts`.
- **A performance change or claim:** apply [explain the number](./docs/principles/explain-the-number.md), [keep the hot path lean](./docs/principles/keep-the-hot-path-lean.md), and [redesign before you cache](./docs/principles/redesign-before-you-cache.md). Run `pnpm run bench`, with and without `--slow`, and `pnpm run bench:micro`. A new hot path gets a case in `test/micro/`.
- **Comments, JSDoc, changesets, commits, PR descriptions, and repo markdown:** load the [`simplified-technical-english`](./.claude/skills/simplified-technical-english/SKILL.md) skill.

## Principles

Short, named rules for how to work. They are the methods that meet the [north star](#north-star). Each name links to its full rule. When you apply a principle, name it and the decision it changed. [docs/principles/README.md](./docs/principles/README.md) explains the format.

- [Write less code](./docs/principles/write-less-code.md) (code, prose): the smallest change that meets the task. Each export is API.
- [Subtract before you add](./docs/principles/subtract-before-you-add.md) (code, prose): remove a cause before you guard it.
- [Reuse before you build](./docs/principles/reuse-before-you-build.md) (code): search `src/core`, React, TanStack Query, plugin-rsc, and Web APIs first.
- [Minimize reader load](./docs/principles/minimize-reader-load.md) (code, prose): code and prose that read in one pass.
- [Experience first](./docs/principles/experience-first.md) (code, prose): judge a change at the call site and in the changelog.
- [Agent first](./docs/principles/agent-first.md) (code, prose): stable error codes with a fix, a JSON route manifest, and docs an agent need not guess from.
- [Name the arguments](./docs/principles/name-the-arguments.md) (code): a public function takes one named object, or a subject and then one options object.
- [Make illegal states unrepresentable](./docs/principles/make-illegal-states-unrepresentable.md) (code): contracts in types.
- [Pure core, effects at the edges](./docs/principles/pure-core-effects-at-the-edges.md) (code): pure functions in the core, React and I/O at the edges.
- [Derive, don't sync](./docs/principles/derive-dont-sync.md) (code): compute keys, manifests, and lists from the route table.
- [Validate at the boundary](./docs/principles/validate-at-the-boundary.md) (code): check the route table once, at build and startup.
- [Migrate callers, then delete](./docs/principles/migrate-callers-then-delete.md) (code): no two paths for one job.
- [Fix root causes](./docs/principles/fix-root-causes.md) (code): fix the cause, not the symptom.
- [One pipeline for development and production](./docs/principles/one-pipeline.md) (code): a stage differs only where its job differs.
- [Stay close to Vite](./docs/principles/stay-close-to-vite.md) (code, prose): an app runs `app-server start` (Vite inside `@ngrok/app-server`) and `vite build`.
- [Add no round trips to a navigation](./docs/principles/zero-round-trip-navigation.md) (code): a prefetched navigation makes no request.
- [Ship no unused JavaScript](./docs/principles/ship-no-unused-js.md) (code): a page loads only the client code it runs.
- [Stream, don't buffer](./docs/principles/stream-dont-buffer.md) (code): send the shell first, then each hole as it settles.
- [Keep the hot path lean](./docs/principles/keep-the-hot-path-lean.md) (code): do work once, at build or setup. Per request or navigation, start independent work together and parse once. Route matching costs a lookup.
- [Start work together, commit in order](./docs/principles/start-work-together.md) (code): route code, data, and payloads start together, with no waterfall and no out-of-order commit. Measure wall clock.
- [Do only what the response needs](./docs/principles/do-only-what-the-response-needs.md) (code): remove a render, encode, or fetch before you make it faster.
- [Budget memory, and leak nothing](./docs/principles/leak-nothing.md) (code): each kept value has an owner and a limit; memory must not grow over many navigations or requests.
- [Redesign before you cache](./docs/principles/redesign-before-you-cache.md) (code): a cache is a smell. Remove the need for it first; a cache that stays must beat the best design with no cache, in a benchmark.
- [Explain the number](./docs/principles/explain-the-number.md) (code, prose): say how you measured it.
- [Test behavior, not implementation](./docs/principles/test-behavior-not-implementation.md) (code): assert what a visitor sees and the requests a page makes.
- [Prove it works](./docs/principles/prove-it-works.md) (code, prose): run the check, and say what you ran.
- [Sequence verifiable units](./docs/principles/sequence-verifiable-units.md) (code): small steps, each checked.
- [Encode lessons in structure](./docs/principles/encode-lessons-in-structure.md) (code, prose): a check beats a doc rule.
- [Guard the context window](./docs/principles/guard-the-context-window.md) (code, prose): load only what the task needs.

## Rules

- Every published change needs a changeset (`pnpm changeset`). The package is `0.x`: a breaking change is a `minor`, any other change a `patch`. A new build error, a changed error code, and a removed export are breaking ([Least surprising](./docs/north-star.md#least-surprising)).
- A breaking change that serves the north star is welcome. Make it outright, with no deprecation and no compat shim, and say what breaks in its changeset.
- A PR is an intermediate step, and the history gets a squash later. Fix each correctness bug that a review finds. Log the other findings in an issue and do not polish them. Do one review round for each PR, and a second round only when round one found a P1 in new code.
- An approval lets the work continue. It does not endorse the design. Never call merged work settled or decided by its approver. Keep direction calls, such as route kinds, RSC opt-in, and API shape, easy to reverse, and name each one in the report and the PR description so that the owner can weigh in on it apart from the approval.
- A comment says why, not what. Start it with `Why:` when it explains a choice.
- Lint turns on every oxlint category. A rule goes off only in `.oxlintrc.json`, with a reason. A suppression comment also gives a reason: `// oxlint-disable-next-line <rule> -- <reason>`.
- Check for no value with `== null` and `!= null`.
- `src/core` imports nothing. `src/client` and `src/compat` import no Node.js module, no Vite, and no server module. Lint enforces both.
- A framework error is an `EbiError` with a code from `src/core/errors.ts`.
- Tests assert behavior that a caller sees. A navigation test asserts the exact requests. A fix comes with a test that fails without it.

## Before you edit

- Search before you create a helper, a hook, or a dependency. Look in `src/core` first.
- Other sessions can work in the same checkout. Run `git status` before you stage, and stage by path. Never `git add -A`.
- Do not revert a working-tree change you did not make. Ask first.

## Before you finish

Run checks when a coherent unit of work is done and again before the final response, not after each edit.

1. Read `git diff` for your files. Check them against the files that [Route by task](#route-by-task) names, and fix the drift.
2. Run `pnpm run fmt`, `pnpm run lint`, `pnpm run typecheck`, and `pnpm run test`, and make them pass. For a change in `src/client`, `src/server`, or `src/vite`, also run `pnpm run build` and `pnpm run test:fixtures`.
3. Stop each process you start: a dev server, a built server, or a test watcher.
4. A published change has a changeset with the bump from [Rules](#rules).
5. Do the [north-star pass](#north-star), and put it in the PR description. Name the principles you applied and the decision each one changed. End with a `Conventions pass:` note that says what you checked. If you did not run a check, say why.

## Commands

```sh
pnpm install
pnpm run fmt            # oxfmt; never hand-format
pnpm run lint           # oxlint, type-aware
pnpm run typecheck
pnpm run test           # vitest: unit tests and lint-rule tests
pnpm run build          # tsdown into dist/
pnpm run test:fixtures  # builds the site and app fixtures and checks them in Chromium; build first
pnpm run bench          # app fixture against React Router 8: Core Web Vitals, JS, navigations; --slow for mobile, --check for budgets
node dist/cli/cli.js routes test/fixtures/app/routes.ts --json  # the route manifest
node dist/cli/cli.js explain EBI_ROUTE_NO_MODULE               # an error's cause and fix
```

Do not pipe a check through `tail` or `head`. The pipe returns the exit code of the last command, so a failed check looks green. Set `pipefail` or redirect to a file instead.
