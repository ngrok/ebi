import { describe, expect, it, vi } from "vitest";

import { routeQueries, runWithBudget } from "./stream.js";

describe("runWithBudget", () => {
	it("carries the data of a query that answers in time", async () => {
		const entry = await runWithBudget({
			options: { queryKey: ["a"], queryFn: async () => "data" },
			budgetMs: 1000,
		});

		expect(entry).toMatchObject({ key: ["a"], ok: true, data: "data" });
	});

	it("hands a late query to the client as the same running request", async () => {
		vi.useFakeTimers();
		const { promise, resolve } = Promise.withResolvers<string>();
		const queryFn = vi.fn<() => Promise<string>>(async () => promise);
		const pending = runWithBudget({ options: { queryKey: ["slow"], queryFn }, budgetMs: 50 });
		await vi.advanceTimersByTimeAsync(50);
		const entry = await pending;

		expect(entry.ok).toBe(false);

		resolve("late data");

		// Why: the client resumes this promise; a second call would be a second request.
		await expect(entry.ok ? undefined : entry.late).resolves.toBe("late data");
		expect(queryFn).toHaveBeenCalledTimes(1);

		vi.useRealTimers();
	});

	it("reports a failed query as not ok, with nothing to resume", async () => {
		const entry = await runWithBudget({
			options: {
				queryKey: ["bad"],
				queryFn: async () => {
					throw new Error("boom");
				},
			},
			budgetMs: 1000,
		});

		expect(entry).toStrictEqual({ key: ["bad"], ok: false });
	});
});

describe("routeQueries", () => {
	it("starts each declared query together, with the route's params", async () => {
		const started: string[] = [];
		const entries = await routeQueries({
			search: {},
			params: { id: "7" },
			budgetMs: 1000,
			prefetch: ({ params, prefetch }) => {
				for (const name of ["one", "two"]) {
					prefetch({
						queryKey: [name, params.id],
						queryFn: async () => {
							started.push(name);
							return name;
						},
					});
				}
			},
		});

		expect(entries.map((entry) => entry.key)).toStrictEqual([
			["one", "7"],
			["two", "7"],
		]);
		expect(started).toStrictEqual(["one", "two"]);
	});
});
