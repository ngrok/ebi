// Query options as plain objects, so the route table imports no React Query code.

/** Why `URLSearchParams`: Flight sends it as its entries, so the server must render what the browser decodes. */
export const shapeQuery = {
	queryKey: ["shape"],
	queryFn: async (): Promise<URLSearchParams> => Promise.resolve(new URLSearchParams("x=1")),
};

export const slowQuery = {
	queryKey: ["slow"],
	queryFn: async (): Promise<string> =>
		new Promise((resolve) => {
			setTimeout(() => {
				resolve("ready");
			}, 20);
		}),
};
