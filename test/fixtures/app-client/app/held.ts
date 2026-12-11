/** When the server started to load each module of the `held` routes, in ms. */
export const starts: number[] = [];

/** Waits on the server, as a module with a slow top-level `await` does. The browser does not wait. */
export async function hold(): Promise<void> {
	if (typeof document !== "undefined") {
		return;
	}
	starts.push(performance.now());
	await new Promise((resolve) => {
		setTimeout(resolve, 150);
	});
}
