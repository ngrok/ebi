// Query options as plain objects, so the route table imports no React Query code.
import { createElement } from "react";
import type { ReactNode } from "react";

import { Hint } from "./hint.tsx";

/** Data that JSON holds, so the server sends it with no Flight render. */
export const plainQuery = {
	queryKey: ["plain"],
	queryFn: async (): Promise<{ shape: string }> => Promise.resolve({ shape: "round" }),
};

/** Why `URLSearchParams`: JSON does not hold it, and Flight sends it as its entries. */
export const shapeQuery = {
	queryKey: ["shape"],
	queryFn: async (): Promise<URLSearchParams> => Promise.resolve(new URLSearchParams("x=1")),
};

/** Why an element: JSON does not hold it, and its server component asks for a preload. */
export const hintQuery = {
	queryKey: ["hint"],
	queryFn: async (): Promise<{ view: ReactNode }> => Promise.resolve({ view: createElement(Hint) }),
};

/** Slower than the budget of the `late` route, and than the wait of the build. */
export const slowQuery = {
	queryKey: ["slow"],
	queryFn: async (): Promise<string> =>
		new Promise((resolve) => {
			setTimeout(() => {
				resolve("ready");
			}, 20);
		}),
};

let runs = 0;

/**
 * Says where it ran, and which run of that place it was. Why: a check must tell the data of a
 * request from the data of the build, and the server's data from the browser's.
 */
export const whereQuery = {
	queryKey: ["where"],
	queryFn: async (): Promise<string> => {
		runs += 1;
		return Promise.resolve(`${typeof document === "undefined" ? "server" : "browser"}:${runs}`);
	},
};

/**
 * Where a query ran, and which run of `name` in the process it was, so a check can tell a second
 * request from the server's own. Why a global: the server has one copy of this module for
 * `prefetch` and another for the components.
 */
function nextRun(name: string): string {
	const runs = Number(Reflect.get(globalThis, name) ?? 0) + 1;
	Reflect.set(globalThis, name, runs);
	return `${typeof document === "undefined" ? "server" : "browser"}:${runs}`;
}

/** Slower than the budget of each root layout that declares it. */
export const lateQuery = {
	queryKey: ["late"],
	queryFn: async (): Promise<string> =>
		new Promise((resolve) => {
			setTimeout(() => {
				resolve(nextRun("lateRuns"));
			}, 150);
		}),
};

/** Slower than the budget of each page that declares it. */
export const tardyQuery = {
	queryKey: ["tardy"],
	queryFn: async (): Promise<string> =>
		new Promise((resolve) => {
			setTimeout(() => {
				resolve(nextRun("tardyRuns"));
			}, 20);
		}),
};

/** Fails after the budget of the page that declares it. */
export const brokenQuery = {
	queryKey: ["broken"],
	retry: false,
	queryFn: async (): Promise<string> =>
		new Promise((_resolve, reject) => {
			setTimeout(() => {
				reject(new Error(`broken ${nextRun("brokenRuns")}`));
			}, 20);
		}),
};

/** Never answers, and ignores its signal. */
export const stuckQuery = {
	queryKey: ["stuck"],
	queryFn: async (): Promise<string> => Promise.withResolvers<string>().promise,
};

/**
 * Says how many loaders of the session gate ended in the process before the query started. Why: a
 * check must tell a query that started with the gate's loader from one that waited for it, and the
 * server's data from the browser's.
 */
export const wardQuery = {
	queryKey: ["ward"],
	queryFn: async (): Promise<string> =>
		Promise.resolve(
			typeof document === "undefined"
				? `ward-data:${String(Reflect.get(globalThis, "gateLoads") ?? 0)}`
				: "browser",
		),
};

/**
 * Never answers. It ends when its signal aborts, and a global says which of the two it did. Another
 * global counts its runs.
 */
export const heldQuery = {
	queryKey: ["held"],
	queryFn: async ({ signal }: { signal: AbortSignal }): Promise<string> =>
		new Promise((_resolve, reject) => {
			Reflect.set(globalThis, "heldRuns", Number(Reflect.get(globalThis, "heldRuns") ?? 0) + 1);
			Reflect.set(globalThis, "heldQuery", "running");
			signal.addEventListener("abort", () => {
				Reflect.set(globalThis, "heldQuery", "aborted");
				reject(new Error("the held query ended"));
			});
		}),
};

/**
 * A `prefetch` that a route table imports and that has no value, such as one that a flag turns
 * off. Why: the browser's route table has a function in its place.
 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the route table types `prefetch` as a function.
export const noPrefetch = undefined as unknown as () => void;

/** Slower than the start of the app in the browser, and inside the budget of the `dyed` route. */
export const lazyQuery = {
	queryKey: ["lazy"],
	queryFn: async (): Promise<string> =>
		new Promise((resolve) => {
			setTimeout(() => {
				resolve("dyed");
			}, 300);
		}),
};

/**
 * Says whether it started while the loader of the `beside` route ran. It waits for the loader's flag
 * for 500 ms at most, then tells the loader that it started. Why globals: the server has one copy
 * of this module for `prefetch` and another for the components.
 */
export const besideQuery = {
	queryKey: ["beside"],
	queryFn: async (): Promise<string> => {
		const deadline = performance.now() + 500;
		while (Reflect.get(globalThis, "besideLoader") !== true && performance.now() < deadline) {
			// oxlint-disable-next-line no-await-in-loop -- each turn waits for the loader's flag.
			await new Promise((resolve) => {
				setTimeout(resolve, 5);
			});
		}
		const beside = Reflect.get(globalThis, "besideLoader") === true;
		Reflect.set(globalThis, "besideQuery", true);
		return `started:${beside ? "beside" : "after"}`;
	},
};

/**
 * Ends 600 ms after it starts: after the loader and the component of the session gate, and inside
 * the budget of the `ward-slow` route. Why: a check must tell a query that ends after the gate's
 * component refused from one that ended before.
 */
export const afterGateQuery = {
	queryKey: ["after-gate"],
	queryFn: async (): Promise<string> =>
		new Promise((resolve) => {
			setTimeout(() => {
				resolve("after-gate-data");
			}, 600);
		}),
};

/**
 * The query of the `tallied` page. It answers when `ownQuery` starts, or after 1 s, and counts its
 * answers of the process in a global. Why the 1 s: a server that starts `ownQuery` late must fail
 * the check, not stop the document.
 */
export const turnQuery = {
	queryKey: ["turn"],
	queryFn: async (): Promise<string> => {
		if (typeof document !== "undefined") {
			return "browser";
		}
		await new Promise<void>((resolve) => {
			Reflect.set(globalThis, "turnRelease", resolve);
			setTimeout(resolve, 1000);
		});
		Reflect.deleteProperty(globalThis, "turnRelease");
		const answers = Number(Reflect.get(globalThis, "turnAnswers") ?? 0) + 1;
		Reflect.set(globalThis, "turnAnswers", answers);
		return String(answers);
	},
};

/**
 * The own data of the `tally` layout, which no route declares. It says how many `turnQuery` answers
 * the process had when it started. Why no answer in a build: no `turnQuery` runs there, so the
 * layout's boundary is a hole of the shell, and each request starts this query.
 */
export const ownQuery = {
	queryKey: ["own"],
	queryFn: async (): Promise<string> => {
		if (typeof document !== "undefined") {
			return "browser";
		}
		const answers = Number(Reflect.get(globalThis, "turnAnswers") ?? 0);
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `turnQuery` wrote its own resolver.
		const release = Reflect.get(globalThis, "turnRelease") as (() => void) | undefined;
		if (release == null && answers === 0) {
			return Promise.withResolvers<string>().promise;
		}
		release?.();
		return String(answers);
	},
};
