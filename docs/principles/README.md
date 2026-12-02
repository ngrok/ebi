# Principles

Each file names one principle: the rule, why it matters, where it applies, the signs that a change missed it, where this repo already states it, and what checks it. [AGENTS.md](../../AGENTS.md#principles) lists them. They are the methods that meet the [north star](../north-star.md): when a principle and a goal of the north star pull apart, the goal wins.

A principle never restates its owner doc. The owner doc stays the tie-breaker, and the principle links to it.

When you apply a principle to a change, name it and the decision that it changed. A name with no decision adds nothing.

## Rules for this directory

- Each principle makes sense to a human reviewer with no agent involved.
- Each file has the same six parts: the rule, **Why**, **Applies to**, **Signs you missed it**, **In this repo**, and **Enforced by**.
- Add a principle only when it changes decisions that the existing ones do not cover. Then add it to the list in `AGENTS.md`.

## Where they come from

This directory starts as a copy of the principles of the app-server repo, with signs and examples for a framework. Most of those come from the mantle and frontend repos. [Keep the hot path lean](./keep-the-hot-path-lean.md) comes from the frontend repo's rules for server and hot-path performance. Five come from app-server's rules for a server, changed for a framework: [stream, don't buffer](./stream-dont-buffer.md), [one pipeline for development and production](./one-pipeline.md), [stay close to Vite](./stay-close-to-vite.md), [add no round trips to a navigation](./zero-round-trip-navigation.md), and [redesign before you cache](./redesign-before-you-cache.md). The six-part format comes from the principle skills in pstack.

Two are for this framework only:

- [Ship no unused JavaScript](./ship-no-unused-js.md): a page ships only the client code that it runs.
- [Agent first](./agent-first.md): each error has a stable code and a fix, and each output is machine-readable.

A route's queries have one declaration, its `prefetch`, which drives prefetch, navigation, and SSR. [Derive, don't sync](./derive-dont-sync.md) covers that rule, so it has no file of its own.
