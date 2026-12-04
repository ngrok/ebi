import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { describe, expect, it, vi } from "vitest";

import { dynamic, scope } from "./request.ts";

/** A server component of a prerender: it holds `held` while it waits for `dynamic()`. */
async function component(held: object): Promise<object> {
	await dynamic();
	return held;
}

/** Runs one component in the scope of a prerender, as the build does, and returns what it held. */
function prerenderOne(): WeakRef<object> {
	const held = {};
	const prerender = { dynamicReached: false, nonce: "", onDynamic: () => undefined };
	scope.run({ request: new Request("http://build.local/"), prerender }, () => {
		// The component never returns: the build cuts off its render.
		component(held).catch(() => undefined);
	});
	return new WeakRef(held);
}

describe("dynamic", () => {
	it("resolves at once for a request", async () => {
		await expect(
			scope.run({ request: new Request("http://app.example/") }, async () => dynamic()),
		).resolves.toBeUndefined();
	});

	it("leaves no component of a prerender that waited for it in memory", async () => {
		setFlagsFromString("--expose-gc");
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- V8's `gc` function, which the flag adds.
		const collect = runInNewContext("gc") as () => void;
		const components = Array.from({ length: 8 }, () => prerenderOne());

		// Why: a function that waits for a promise stays in memory as long as the promise does. With
		// one promise for the module, each component of the build stayed until the build ended.
		await vi.waitFor(() => {
			collect();

			expect(components.filter((item) => item.deref() != null)).toHaveLength(0);
		});
	});
});
