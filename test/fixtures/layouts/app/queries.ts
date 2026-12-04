// Query options as plain objects, so the route table imports no React Query code.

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
