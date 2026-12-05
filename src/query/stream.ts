import type { Params, PrefetchFn, QueryEntry, QueryOptionsLike } from "../core/routes.js";

/**
 * Runs one query on the server with a time budget. In time, the entry carries the data. Late, it
 * carries the running promise, so the browser resumes the server's request and does not start another.
 *
 * @example
 * await runWithBudget({ options: endpointQueries.list(), budgetMs: 300 }); // => { key: ["endpoints"], ok: true, data, at }
 */
export async function runWithBudget({
	options,
	budgetMs,
}: {
	options: QueryOptionsLike;
	budgetMs: number;
}): Promise<QueryEntry> {
	const { queryKey: key, queryFn } = options;
	if (queryFn == null) {
		return { key, ok: false };
	}
	const full = Promise.resolve().then(() =>
		queryFn({ queryKey: key, signal: AbortSignal.timeout(30_000) }),
	);
	// Why: a late query that fails must not reject with no handler on the server.
	full.catch(() => undefined);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<"timeout">((resolve) => {
		timer = setTimeout(resolve, budgetMs, "timeout");
	});
	const first = await Promise.race([
		full.then(
			(data) => ({ data }),
			() => "error" as const,
		),
		timedOut,
	]);
	clearTimeout(timer);
	if (typeof first === "object") {
		return { key, ok: true, data: first.data, at: Date.now() };
	}
	return first === "timeout" ? { key, ok: false, late: full } : { key, ok: false };
}

/**
 * Starts each query that a route declares, together, each with the same budget.
 *
 * @example
 * await routeQueries({ prefetch: routes.endpoints.prefetch, params: {}, budgetMs: 300 });
 */
export async function routeQueries({
	prefetch,
	params,
	search,
	budgetMs,
}: {
	prefetch: PrefetchFn;
	params: Params;
	search: unknown;
	budgetMs: number;
}): Promise<QueryEntry[]> {
	const declared: QueryOptionsLike[] = [];
	prefetch({
		params,
		search,
		prefetch: (options) => {
			declared.push(options);
		},
	});
	return Promise.all(declared.map(async (options) => runWithBudget({ options, budgetMs })));
}

/**
 * The entries with each late query waited for: its data, or not ok when it failed. Why: a document
 * with no Suspense boundary above its queries has no boundary to hand to the browser, so it waits.
 *
 * @example
 * await settleLate([{ key: ["slow"], ok: false, late: Promise.resolve("data") }]); // => [{ key: ["slow"], ok: true, data: "data", at }]
 */
export async function settleLate(entries: readonly QueryEntry[]): Promise<QueryEntry[]> {
	return Promise.all(
		entries.map(async (entry): Promise<QueryEntry> => {
			if (entry.ok || entry.late == null) {
				return entry;
			}
			const { key, late } = entry;
			return late.then(
				(data) => ({ key, ok: true, data, at: Date.now() }),
				() => ({ key, ok: false }),
			);
		}),
	);
}
