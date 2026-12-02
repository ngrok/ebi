# North star

These are the goals of each change to `@ngrok/ebi`: its code, its route API, its defaults, its errors, its CLI output, and its docs. They are not negotiable, and they apply at all times. No task, deadline, or diff size is a reason to skip one. [AGENTS.md](../AGENTS.md#north-star) lists them, so each human and each agent reads them before the first edit.

The goals have no order. They work together: a change that meets five goals and fails one is not done.

## How to use the goals

- **Before you design:** for each goal, ask what the change does to it. Choose the design that meets all six. The [principles](./principles/README.md) are the methods that get you there.
- **Before you finish:** do a north-star pass. For each goal, say in one line how the change meets it. Put the pass in the pull request (PR) description. The [PR template](../.github/pull_request_template.md) has a section for it.
- **When two goals pull apart:** find a design that meets both. If you cannot, say the trade-off and the reason in the PR. Never trade **Correct**. Never make the trade without a word in the PR.
- **In review:** a goal that a change fails is a blocking finding, as a failed test is.

## Correct

Each page is right in site mode and in app mode, on the server and after hydration, in development and in production, and with JavaScript off. A route gives the same HTML from the server as the client renders after hydration, so React reports no hydration mismatch. A form posts and redirects with no JavaScript, and the same form works with JavaScript as an enhancement. It is also right at the edges: a navigation that a second click cancels, a stream that errors, a prerendered shell that a deploy made old, a query that misses its time budget, and a bad route definition. A correct framework never gives one visitor the data of another visitor, and it never puts private data in a static shell.

- **Served by:** [fix root causes](./principles/fix-root-causes.md), [validate at the boundary](./principles/validate-at-the-boundary.md), [make illegal states unrepresentable](./principles/make-illegal-states-unrepresentable.md), [one pipeline](./principles/one-pipeline.md), [test behavior, not implementation](./principles/test-behavior-not-implementation.md), and [prove it works](./principles/prove-it-works.md).
- **Signs you missed it:** a test that asserts the code and not what a visitor sees, a check that you did not run, a fixture that you tested in one mode only, or a default that is safe only for the apps that you tested.

## Least surprising

The framework does what an app developer expects from the name of an export and from the docs. A route module, a loader, an action, and a hook act as their React and React Router namesakes do, unless the docs say why they differ. A safe default is on, and a feature that can change who sees which data, such as a shared prerendered shell, is off for a route until the app turns it on. One job has one way to do it. An upgrade never changes the behavior of an app with no word in the changeset, and a breaking change gets a `minor` bump. A change is breaking when an app that worked must change its code, its config, or a route file to work as before. A new build error for a route that built before, a renamed error code, and a removed export are breaking. A fix of a wrong answer is not, but its changeset says what changes.

- **Served by:** [experience first](./principles/experience-first.md), [one pipeline](./principles/one-pipeline.md), [stay close to Vite](./principles/stay-close-to-vite.md), [migrate callers, then delete](./principles/migrate-callers-then-delete.md), and [derive, don't sync](./principles/derive-dont-sync.md).
- **Signs you missed it:** two exports that do the same job but act differently, a hook that acts in a different way in site mode and in app mode with no word in the docs, a new build error with a `patch` bump, or a changeset that a developer must read twice.

## Fast

Each navigation and each first load does the least work that its page needs. Measure four things:

- the latency of a prefetched navigation, which must make zero requests
- the latency of a cold navigation, which must start each request that it needs together
- the first-load JavaScript of each page, in gzip bytes
- time to first byte (TTFB), first contentful paint (FCP), largest contentful paint (LCP), and interaction to next paint (INP)

React Router is the baseline. The prototype measured a prefetched navigation at 88 ms against 374 ms on React Router 8, and a cold app navigation at 305–407 ms against 939–977 ms. Never make one of the four numbers worse with no word in the PR.

- **Served by:** [add no round trips to a navigation](./principles/zero-round-trip-navigation.md), [ship no unused JavaScript](./principles/ship-no-unused-js.md), [stream, don't buffer](./principles/stream-dont-buffer.md), [keep the hot path lean](./principles/keep-the-hot-path-lean.md), [redesign before you cache](./principles/redesign-before-you-cache.md), and [explain the number](./principles/explain-the-number.md).
- **Signs you missed it:** a claim of speed with no measurement, a request on a prefetched navigation, two requests of one navigation that start one after the other, or a client component on a page that does not run it.

## Delightful

The visitor gets a page that paints at once, a navigation that feels instant, and a form that works before the JavaScript loads. The app developer gets a route API that works on the first try, and an error that names the bad value and the fix. The agent that drives the framework gets a stable error code, a route manifest that it can read as JSON, and a doc that tells it what to do. The README example runs as it is.

- **Served by:** [experience first](./principles/experience-first.md), [agent first](./principles/agent-first.md), and [minimize reader load](./principles/minimize-reader-load.md).
- **Signs you missed it:** a step that each app must remember, a silent failure, an error with no code, or a doc that an agent must guess from.

## Clean

The change is the smallest that meets the task, and each part reads in one pass. Each export is API that the project keeps. The core stays pure, and the server, the client, and the Vite plugin hold the effects.

- **Served by:** [write less code](./principles/write-less-code.md), [subtract before you add](./principles/subtract-before-you-add.md), [reuse before you build](./principles/reuse-before-you-build.md), [minimize reader load](./principles/minimize-reader-load.md), and [pure core, effects at the edges](./principles/pure-core-effects-at-the-edges.md).
- **Signs you missed it:** a helper that already exists in `src/core`, React, TanStack Query, or `@vitejs/plugin-rsc`, an option that no app asked for, or a second path for one job.

## Efficient

The framework uses few resources outside the navigation too: memory in the browser and on the server, the bytes that it sends, the size of the deploy, the build time, and the context window of the next agent. A cost that grows with the app, such as with each route, each segment, or each prerendered page, has a measured limit.

- **Served by:** [ship no unused JavaScript](./principles/ship-no-unused-js.md), [keep the hot path lean](./principles/keep-the-hot-path-lean.md), [stream, don't buffer](./principles/stream-dont-buffer.md), [redesign before you cache](./principles/redesign-before-you-cache.md), [explain the number](./principles/explain-the-number.md), and [guard the context window](./principles/guard-the-context-window.md).
- **Signs you missed it:** a client segment cache with no size limit, a route manifest that each page downloads in full, a build step that runs work twice, or a doc that each task loads but few tasks need.
