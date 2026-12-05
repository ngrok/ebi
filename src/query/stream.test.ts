import { describe, expect, it, vi } from "vitest";

import { routeQueries, runWithBudget, settleLate } from "./stream.js";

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

describe("settleLate", () => {
	it("waits for each late query, and keeps the place of each entry", async () => {
		const done = { key: ["done"], ok: true as const, data: 1, at: 5 };
		const entries = await settleLate([
			{ key: ["slow"], ok: false, late: Promise.resolve("late data") },
			done,
			{ key: ["bad"], ok: false, late: Promise.reject(new Error("boom")) },
			{ key: ["none"], ok: false },
		]);

		expect(entries).toStrictEqual([
			{ key: ["slow"], ok: true, data: "late data", at: expect.any(Number) },
			done,
			{ key: ["bad"], ok: false },
			{ key: ["none"], ok: false },
		]);
	});
});
