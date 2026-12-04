# North star

These are the goals of each change to `@ngrok/ebi`: its code, its route API, its defaults, its errors, its CLI output, and its docs. They are not negotiable, and they apply at all times. No task, deadline, or diff size is a reason to skip one. [AGENTS.md](../AGENTS.md#north-star) lists them, so each human and each agent reads them before the first edit.

The goals have no order. They work together: a change that meets five goals and fails one is not done.

## How to use the goals

- **Before you design:** for each goal, ask what the change does to it. Choose the design that meets all nine. The [principles](./principles/README.md) are the methods that get you there.
- **Before you finish:** do a north-star pass. For each goal, say in one line how the change meets it. Put the pass in the pull request (PR) description. The [PR template](../.github/pull_request_template.md) has a section for it.
- **When two goals pull apart:** find a design that meets both. If you cannot, say the trade-off and the reason in the PR. Never trade **Correct**. Never make the trade without a word in the PR.
- **In review:** a goal that a change fails is a blocking finding, as a failed test is.

## Correct

Each page is right in site mode and in app mode, on the server and after hydration, in development and in production, and with JavaScript off. A route gives the same HTML from the server as the client renders after hydration, so React reports no hydration mismatch. A form posts and redirects with no JavaScript, and the same form works with JavaScript as an enhancement. It is also right at the edges: a navigation that a second click cancels, a stream that errors, a prerendered shell that a deploy made old, a query that misses its time budget, and a bad route definition. A correct framework never gives one visitor the data of another visitor, and it never puts private data in a static shell.

- **Served by:** [fix root causes](./principles/fix-root-causes.md), [validate at the boundary](./principles/validate-at-the-boundary.md), [make illegal states unrepresentable](./principles/make-illegal-states-unrepresentable.md), [one pipeline](./principles/one-pipeline.md), [test behavior, not implementation](./principles/test-behavior-not-implementation.md), and [prove it works](./principles/prove-it-works.md).
- **Signs you missed it:** a test that asserts the code and not what a visitor sees, a check that you did not run, a fixture that you tested in one mode only, or a default that is safe only for the apps that you tested.

## Least surprising

The framework does what an app developer expects from the name of an export and from the docs. A route module, a loader, an action, and a hook act as their React and React Router namesakes do, unless the docs say why they differ. A safe default is on, and a feature that can change who sees which data, such as a shared prerendered shell, is off for a route until the app turns it on. One job has one way to do it. An upgrade never changes the behavior of an app with no word in the changeset, and a breaking change gets a `minor` bump. A change is breaking when an app that worked must change its code, its config, or a route file to work as before. A new build error for a route that built before, a renamed error code, and a removed export are breaking. A fix of a wrong answer is not, but its changeset says what changes. A breaking change that serves the other goals is welcome: make it outright, with no deprecation and no compat shim. Its changeset is the word that keeps it from being a surprise.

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

## Typesafe

The route table is the one source of types. A link, a `navigate` call, a redirect, and a `useParams` or `useSearch` call get their path, params, and search params from it, and a typo is a type error. Loader data and action results flow to the component with no annotation and no cast. A search param has one codec, so a route reads, writes, and spreads it as typed values. A type that the compiler cannot check, such as a string path or an `any`, is a gap that the docs name.

- **Served by:** [make illegal states unrepresentable](./principles/make-illegal-states-unrepresentable.md), [derive, don't sync](./principles/derive-dont-sync.md), [validate at the boundary](./principles/validate-at-the-boundary.md), and [name the arguments](./principles/name-the-arguments.md).
- **Signs you missed it:** a cast at a call site, a path written as a plain string, a generic that each app must pass by hand, or a type test that does not fail on a wrong path.

## Rich and featureful

An app can do each routing and data job that React Router 8, TanStack Start, and Next.js do, without code of its own around ebi: loaders, actions, fetchers, revalidation, blockers, error boundaries, typed search params, prefetch on intent, partial prerendering, streaming, and TanStack Query. The [parity matrix](https://ampcode.com/artifacts/ebi-feature-parity-matrix-react-router-8-tanstack-start-next-faa4cc77-8885-423a-917f-537795c03f43) tracks each job. A feature is built in once and works in site mode and app mode, with RSC on or off. Rich does not mean many options: one well-chosen default beats a prop for each case.

- **Served by:** [experience first](./principles/experience-first.md), [reuse before you build](./principles/reuse-before-you-build.md), and [migrate callers, then delete](./principles/migrate-callers-then-delete.md).
- **Signs you missed it:** a row of the parity matrix that ebi cannot do, a wrapper that the frontend port had to write, or a feature that works only with RSC on.

## Far ahead of the competition

ebi exists because the frameworks that we compared do not meet these goals. So each measured number in [Fast](#fast), each first-load byte count, and each row of the parity matrix is compared with React Router 8, TanStack Start, and Next.js. ebi leads on each one, or the PR says why it does not and what would close the gap. Equal is not the goal.

- **Served by:** [explain the number](./principles/explain-the-number.md), [prove it works](./principles/prove-it-works.md), [add no round trips to a navigation](./principles/zero-round-trip-navigation.md), and [ship no unused JavaScript](./principles/ship-no-unused-js.md).
- **Signs you missed it:** a number that a competitor beats with no word in the PR, a benchmark that runs ebi only, or a feature copied from a competitor with no step past it.

## Clean

The change is the smallest that meets the task, and each part reads in one pass. Each export is API that the project keeps. The core stays pure, and the server, the client, and the Vite plugin hold the effects.

- **Served by:** [write less code](./principles/write-less-code.md), [subtract before you add](./principles/subtract-before-you-add.md), [reuse before you build](./principles/reuse-before-you-build.md), [minimize reader load](./principles/minimize-reader-load.md), and [pure core, effects at the edges](./principles/pure-core-effects-at-the-edges.md).
- **Signs you missed it:** a helper that already exists in `src/core`, React, TanStack Query, or `@vitejs/plugin-rsc`, an option that no app asked for, or a second path for one job.

## Efficient and lightweight

The framework is small: a small client runtime, few dependencies, and no code that an app does not use. It uses few resources outside the navigation too: memory in the browser and on the server, the bytes that it sends, the size of the deploy, the build time, and the context window of the next agent. A cost that grows with the app, such as with each route, each segment, or each prerendered page, has a measured limit.

- **Served by:** [ship no unused JavaScript](./principles/ship-no-unused-js.md), [keep the hot path lean](./principles/keep-the-hot-path-lean.md), [stream, don't buffer](./principles/stream-dont-buffer.md), [redesign before you cache](./principles/redesign-before-you-cache.md), [explain the number](./principles/explain-the-number.md), and [guard the context window](./principles/guard-the-context-window.md).
- **Signs you missed it:** a new runtime dependency that a few lines of code could replace, a client segment cache with no size limit, a route manifest that each page downloads in full, a build step that runs work twice, or a doc that each task loads but few tasks need.
