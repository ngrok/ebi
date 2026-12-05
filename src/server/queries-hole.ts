/**
 * The queries of a page in a prerender: a promise that never settles, so the page's boundary stays
 * a hole that each request fills.
 *
 * Why a new promise for each prerender: React keeps each render that waits for a promise on the
 * promise, with what the render holds, such as its Query client. One promise for the module would
 * keep each prerender of the build in memory until the build ends.
 *
 * @example
 * prerender(<Router initial={{ ...payload, queries: queriesHole() }} client={client} />);
 */
export async function queriesHole(): Promise<never> {
	return new Promise<never>(() => {
		// Never settles: the hole stays open until the prerender aborts.
	});
}
