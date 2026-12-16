import type { Params, PrefetchFn, QueryEntry, QueryOptionsLike } from "../core/routes.js";

/** How long a query can run after it misses its budget. Its signal aborts then, and the query fails. */
const QUERY_DEADLINE_MS = 30_000;

/**
 * One run of a query function. `controller` is there when the function read its `signal`, or when
 * the query is late. `armed` says that the end of a late query is set (see `arm`).
 */
type Run = { full: Promise<unknown>; controller: AbortController | undefined; armed: boolean };

function controllerOf(run: Run): AbortController {
	run.controller ??= new AbortController();
	return run.controller;
}

/**
 * Starts a query function. Why a getter for `signal`: a function that reads no signal then costs
 * no controller, as with the Query client in the browser. `request` is the signal of the request:
 * the run fails with its reason, and calls no function, when the request ended already.
 */
function start({
	key,
	queryFn,
	request,
}: {
	key: readonly unknown[];
	queryFn: NonNullable<QueryOptionsLike["queryFn"]>;
	request: AbortSignal | undefined;
}): Run {
	const run: Run = {
		controller: undefined,
		armed: false,
		full: Promise.resolve().then(() => {
			// Why here: the function runs one step after its route declares the query, and the request
			// can end in that step. A request that ended has no reader.
			request?.throwIfAborted();
			return queryFn({
				queryKey: key,
				get signal() {
					return controllerOf(run).signal;
				},
			});
		}),
	};
	return run;
}

/**
 * The queries that run for one document, by the text of their key. Why: a layout and its page can
 * declare the same query, and the server must send one request for it, as the browser does.
 */
export type RunningQueries = Map<string, Run>;

/** The text of a query key, as TanStack Query's default `hashKey` gives it: object keys in order. */
function keyText(key: readonly unknown[]): string {
	// Why the check: most keys hold no object, and a replacer makes `JSON.stringify` slow.
	if (key.every((part) => typeof part !== "object" || part == null)) {
		return JSON.stringify(key);
	}
	return JSON.stringify(key, (_name, value: unknown) =>
		typeof value === "object" && value != null && !Array.isArray(value)
			? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)))
			: value,
	);
}

function ignore(): void {
	// The reader of the promise gets its error.
}

/**
 * Sets the end of a late query: its signal aborts at the deadline, and when `signal` aborts.
 * Why only for a late query: a query that answers in its budget then costs no timer and no
 * listener. Why a timer and a listener of its own: `AbortSignal.any` with `AbortSignal.timeout`
 * keeps its timer for the 30 s, and the timer keeps the request in memory.
 * Why each end frees the timer, the listener, and the request's signal: a query function that
 * never answers keeps its reaction, and the reaction must not keep the request.
 */
function arm(run: Run, signal: AbortSignal | undefined): AbortSignal {
	const controller = controllerOf(run);
	if (run.armed) {
		return controller.signal;
	}
	run.armed = true;
	/**
	 * What the end of the query frees. `source` is the request's signal. Why not `signal` in a
	 * function here: the reaction of a query that never answers would keep it.
	 */
	const held: {
		source: AbortSignal | undefined;
		timer: ReturnType<typeof setTimeout> | undefined;
	} = { source: signal, timer: undefined };
	const onAbort = (): void => {
		const reason: unknown = held.source?.reason;
		clearTimeout(held.timer);
		held.source = undefined;
		controller.abort(reason);
	};
	if (signal?.aborted === true) {
		onAbort();
		return controller.signal;
	}
	const free = (): void => {
		clearTimeout(held.timer);
		held.source?.removeEventListener("abort", onAbort);
		held.source = undefined;
	};
	held.timer = setTimeout(() => {
		free();
		controller.abort(new DOMException("The query passed its deadline.", "TimeoutError"));
	}, QUERY_DEADLINE_MS);
	// Why: a query that never answers must not keep a server that stops.
	held.timer.unref();
	signal?.addEventListener("abort", onAbort, { once: true });
	void run.full.then(free, free);
	return controller.signal;
}

/**
 * Runs one query on the server with a time budget. In time, the entry carries the data. Late, it
 * carries the running promise, so the browser resumes the server's request and does not start another.
 * The late promise rejects when `signal` aborts, such as when the request ends, and 30 s after
 * the budget.
 * A query whose key is in `running` does not start again: the entry gets the result of that run,
 * with its own budget.
 *
 * @example
 * await runWithBudget({ options: endpointQueries.list(), budgetMs: 300 }); // => { key: ["endpoints"], ok: true, data, at }
 */
export async function runWithBudget({
	options,
	budgetMs,
	signal,
	running,
}: {
	options: QueryOptionsLike;
	budgetMs: number;
	signal?: AbortSignal | undefined;
	running?: RunningQueries | undefined;
}): Promise<QueryEntry> {
	const { queryKey: key, queryFn } = options;
	if (queryFn == null) {
		return { key, ok: false };
	}
	const text = running == null ? "" : keyText(key);
	let run = running?.get(text);
	if (run == null) {
		run = start({ key, queryFn, request: signal });
		running?.set(text, run);
	}
	const { full } = run;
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
	if (first === "error") {
		return { key, ok: false };
	}
	const late = untilAborted(full, arm(run, signal));
	// Why: a late query that fails must not reject with no handler on the server.
	late.catch(ignore);
	return { key, ok: false, late };
}

/**
 * `running`, or the rejection of `signal` when that comes first. Why: a query function can ignore
 * its signal, and a document that waits for the late query must end.
 */
async function untilAborted(running: Promise<unknown>, signal: AbortSignal): Promise<unknown> {
	const { promise: aborted, reject } = Promise.withResolvers<never>();
	const abort = (): void => {
		reject(signal.reason);
	};
	if (signal.aborted) {
		abort();
	}
	signal.addEventListener("abort", abort, { once: true });
	try {
		return await Promise.race([running, aborted]);
	} finally {
		// Why: the listener keeps this promise in memory until the deadline.
		signal.removeEventListener("abort", abort);
	}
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
	signal,
	running,
}: {
	prefetch: PrefetchFn;
	params: Params;
	search: unknown;
	budgetMs: number;
	/** Ends each late query, such as the signal of the request. */
	signal?: AbortSignal | undefined;
	/** The queries of the other routes of the document. */
	running?: RunningQueries | undefined;
}): Promise<QueryEntry[]> {
	// Why: a request that ended has no reader, so its route declares and starts no query.
	signal?.throwIfAborted();
	const declared: QueryOptionsLike[] = [];
	const pending = prefetch({
		params,
		search,
		prefetch: (options) => {
			declared.push(options);
		},
	});
	// Why the wait: an async `prefetch` declares a query after its first `await`, and its rejection
	// must reach the route's boundary. Why the check: most `prefetch` functions return nothing, and
	// their queries then start with no wait.
	if (pending != null) {
		// Why `signal`: a `prefetch` that waits must not hold a request that ended, nor start its
		// queries for it.
		await (signal == null ? pending : untilAborted(pending, signal));
		// Why again: a `prefetch` that answers in the same turn as the abort wins the race.
		signal?.throwIfAborted();
	}
	return Promise.all(
		declared.map(async (options) => runWithBudget({ options, budgetMs, signal, running })),
	);
}
