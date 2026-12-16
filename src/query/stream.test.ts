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

	it("fails a late query at the deadline when its function ignores the signal", async () => {
		vi.useFakeTimers();
		const queryFn = vi.fn<() => Promise<string>>(
			async () => Promise.withResolvers<string>().promise,
		);
		const pending = runWithBudget({ options: { queryKey: ["stuck"], queryFn }, budgetMs: 50 });
		await vi.advanceTimersByTimeAsync(50);
		const entry = await pending;
		const outcome = (entry.ok ? undefined : entry.late)?.then(
			() => "answered",
			(error: unknown) => (error instanceof Error ? error.name : "failed"),
		);
		await vi.advanceTimersByTimeAsync(30_000);

		await expect(outcome).resolves.toBe("TimeoutError");
		expect(queryFn).toHaveBeenCalledTimes(1);

		vi.useRealTimers();
	});

	it("keeps no timer and no listener of the request after a late query answers", async () => {
		vi.useFakeTimers();
		const request = new AbortController();
		const remove = vi.spyOn(request.signal, "removeEventListener");
		const { promise, resolve } = Promise.withResolvers<string>();
		const pending = runWithBudget({
			options: { queryKey: ["slow"], queryFn: async () => promise },
			budgetMs: 50,
			signal: request.signal,
		});
		await vi.advanceTimersByTimeAsync(50);
		const entry = await pending;
		resolve("late data");
		await vi.advanceTimersByTimeAsync(0);

		expect(entry.ok).toBe(false);
		// Why: the timer of the deadline keeps the scope of its request in memory for 30 s.
		expect(vi.getTimerCount()).toBe(0);
		expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));

		vi.useRealTimers();
	});

	it("keeps no timer of the deadline after the request of a late query that never answers aborts", async () => {
		vi.useFakeTimers();
		const request = new AbortController();
		const pending = runWithBudget({
			options: { queryKey: ["stuck"], queryFn: async () => Promise.withResolvers().promise },
			budgetMs: 50,
			signal: request.signal,
		});
		await vi.advanceTimersByTimeAsync(50);
		const entry = await pending;
		request.abort(new Error("the client left"));

		await expect(entry.ok ? undefined : entry.late).rejects.toThrow("the client left");
		// Why: the timer keeps the request in memory, and this query never frees it by its answer.
		expect(vi.getTimerCount()).toBe(0);

		vi.useRealTimers();
	});

	it("keeps no listener of the request after the deadline of a late query that never answers", async () => {
		vi.useFakeTimers();
		const request = new AbortController();
		const remove = vi.spyOn(request.signal, "removeEventListener");
		const pending = runWithBudget({
			options: { queryKey: ["stuck"], queryFn: async () => Promise.withResolvers().promise },
			budgetMs: 50,
			signal: request.signal,
		});
		await vi.advanceTimersByTimeAsync(50);
		const entry = await pending;
		const outcome = (entry.ok ? undefined : entry.late)?.catch(() => "failed");
		await vi.advanceTimersByTimeAsync(30_000);

		await expect(outcome).resolves.toBe("failed");
		expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));

		vi.useRealTimers();
	});

	it("fails a late query when the signal of its request aborts", async () => {
		const request = new AbortController();
		const entry = await runWithBudget({
			options: { queryKey: ["stuck"], queryFn: async () => Promise.withResolvers().promise },
			budgetMs: 5,
			signal: request.signal,
		});
		request.abort(new Error("the client left"));

		await expect(entry.ok ? undefined : entry.late).rejects.toThrow("the client left");
	});

	it.each([
		{ name: "before the budget", read: "early" },
		{ name: "after the budget", read: "late" },
	])("aborts the signal that a query function reads $name, with its request", async ({ read }) => {
		const request = new AbortController();
		const { promise: afterBudget, resolve: pass } = Promise.withResolvers<undefined>();
		let seen: AbortSignal | undefined;
		const entry = await runWithBudget({
			options: {
				queryKey: ["stuck"],
				queryFn: async (context) => {
					if (read === "late") {
						await afterBudget;
					}
					seen = context.signal;
					return Promise.withResolvers().promise;
				},
			},
			budgetMs: 5,
			signal: request.signal,
		});
		pass(undefined);
		await Promise.resolve();
		request.abort(new Error("the client left"));

		expect(entry.ok).toBe(false);
		expect(seen?.aborted).toBe(true);
	});

	it("runs a query one time for the routes of a document that declare its key", async () => {
		const queryFn = vi.fn<() => Promise<string>>(async () => "data");
		const running = new Map();
		const entries = await Promise.all([
			runWithBudget({
				options: { queryKey: ["a", { x: 1, y: 2 }], queryFn },
				budgetMs: 1000,
				running,
			}),
			runWithBudget({
				options: { queryKey: ["a", { y: 2, x: 1 }], queryFn },
				budgetMs: 1000,
				running,
			}),
			runWithBudget({
				options: { queryKey: ["a", { x: 2, y: 1 }], queryFn },
				budgetMs: 1000,
				running,
			}),
		]);

		expect(entries.map((entry) => entry.ok && entry.data)).toStrictEqual(["data", "data", "data"]);
		// Why two: the first two keys are one key to TanStack Query, and the third is another.
		expect(queryFn).toHaveBeenCalledTimes(2);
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

	it("waits for an async `prefetch` before it reads the declared queries", async () => {
		const entries = await routeQueries({
			search: {},
			params: {},
			budgetMs: 1000,
			prefetch: async ({ prefetch }) => {
				await Promise.resolve();
				prefetch({ queryKey: ["after"], queryFn: async () => "data" });
			},
		});

		expect(entries).toMatchObject([{ key: ["after"], ok: true, data: "data" }]);
	});

	it("rejects with the error of an async `prefetch`", async () => {
		const pending = routeQueries({
			search: {},
			params: {},
			budgetMs: 1000,
			prefetch: async () => {
				await Promise.resolve();
				throw new Error("no session");
			},
		});

		await expect(pending).rejects.toThrow("no session");
	});

	it("ends an async `prefetch` that waits when its request ends, and starts no query for it", async () => {
		vi.useFakeTimers();
		const request = new AbortController();
		const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
		const queryFn = vi.fn<() => Promise<string>>(async () => "data");
		const pending = routeQueries({
			search: {},
			params: {},
			budgetMs: 1000,
			signal: request.signal,
			prefetch: async ({ prefetch }) => {
				prefetch({ queryKey: ["declared"], queryFn });
				await held;
			},
		});
		request.abort(new Error("the client left"));

		await expect(pending).rejects.toThrow("the client left");

		release(undefined);
		// Each step after the end of `prefetch` runs.
		await vi.advanceTimersByTimeAsync(0);

		// Why: the queries of a request that ended have no reader.
		expect(queryFn).not.toHaveBeenCalled();

		vi.useRealTimers();
	});

	it("does not call the `prefetch` of a request that ended already", async () => {
		const prefetch = vi.fn<() => void>();
		const pending = routeQueries({
			search: {},
			params: {},
			budgetMs: 1000,
			signal: AbortSignal.abort(new Error("the client left")),
			prefetch,
		});

		await expect(pending).rejects.toThrow("the client left");
		expect(prefetch).not.toHaveBeenCalled();
	});

	it("starts no query when the request ends in the turn in which an async `prefetch` answers", async () => {
		const request = new AbortController();
		const queryFn = vi.fn<() => Promise<string>>(async () => "data");
		const pending = routeQueries({
			search: {},
			params: {},
			budgetMs: 1000,
			signal: request.signal,
			// Why no async function: its promise gets its value some steps later, and the abort then
			// wins the race. This promise has its value already.
			// oxlint-disable-next-line typescript/promise-function-async -- see above.
			prefetch: ({ prefetch }) => {
				prefetch({ queryKey: ["declared"], queryFn });
				request.abort(new Error("the client left"));
				return Promise.resolve();
			},
		});

		await expect(pending).rejects.toThrow("the client left");

		// Each step after the end of `prefetch` runs.
		await Promise.resolve();

		expect(queryFn).not.toHaveBeenCalled();
	});

	it("calls no query function when the request ends in the turn in which its route declares the query", async () => {
		const request = new AbortController();
		const queryFn = vi.fn<() => Promise<string>>(async () => "data");
		const pending = routeQueries({
			search: {},
			params: {},
			budgetMs: 1000,
			signal: request.signal,
			prefetch: ({ prefetch }) => {
				prefetch({ queryKey: ["declared"], queryFn });
			},
		});
		request.abort(new Error("the client left"));

		await expect(pending).resolves.toStrictEqual([{ key: ["declared"], ok: false }]);
		expect(queryFn).not.toHaveBeenCalled();
	});
});
