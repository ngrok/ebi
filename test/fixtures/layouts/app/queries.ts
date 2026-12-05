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
