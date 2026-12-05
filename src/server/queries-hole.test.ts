import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { createElement, Suspense, use } from "react";
import type { ReactNode } from "react";
import { prerender } from "react-dom/static.edge";
import { describe, expect, it, vi } from "vitest";

import { queriesHole } from "./queries-hole.ts";

/** A page that waits for its queries. `held` stands in for what its render holds, such as a Query client. */
function Page({
	queries,
	started,
}: {
	queries: Promise<never>;
	held: object;
	started: () => void;
}): ReactNode {
	started();
	return use(queries);
}

/** Prerenders one page up to its queries' hole, as the build does, and returns what its render held. */
async function prerenderPage(): Promise<WeakRef<object>> {
	const held = {};
	const controller = new AbortController();
	let started: () => void = () => undefined;
	const suspended = new Promise<void>((resolve) => {
		started = resolve;
	});
	const pending = prerender(
		createElement(
			Suspense,
			{ fallback: "Loading" },
			createElement(Page, { queries: queriesHole(), held, started }),
		),
		{ signal: controller.signal, onError: () => undefined },
	);
	await suspended;
	controller.abort(new Error("cutoff"));
	const { prelude } = await pending;
	await new Response(prelude).text();
	return new WeakRef(held);
}

describe("queriesHole", () => {
	it("leaves no prerender that waited for it in memory", async () => {
		setFlagsFromString("--expose-gc");
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- V8's `gc` function, which the flag adds.
		const collect = runInNewContext("gc") as () => void;
		const renders: WeakRef<object>[] = [];
		for (let page = 0; page < 8; page++) {
			renders.push(await prerenderPage());
		}

		// Why: React keeps each render that waits for a promise on that promise. With one hole for each
		// prerender, the render goes with its hole. With one hole for the module, each of the 8 stayed.
		// Why 1 and not 0: React itself keeps the last render that it ran.
		await vi.waitFor(() => {
			collect();

			expect(renders.filter((render) => render.deref() != null).length).toBeLessThanOrEqual(1);
		});
	});
});
