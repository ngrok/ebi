// The client chunks of each route, read from its prerendered segment files, so the router can
// preload them while it fetches a segment.

/** The part of plugin-rsc's assets manifest that this module reads. */
export type AssetsManifest = {
	clientEntryDeps: { js: readonly string[] };
	clientReferenceDeps: Record<string, { js: readonly string[] } | undefined>;
};

/** A Flight row that imports a client reference: `<id>:I["<reference key>", …]`. */
const IMPORT_ROW = /^[\da-f]+:I(?<json>\[.*\])$/gmu;

/**
 * The JS chunks that each route's segments import, without the chunks that the client entry
 * already loads. Routes with no extra chunks are left out.
 *
 * @example
 * segmentPreloads([{ routeId: "about", data }], assets); // => { about: ["/assets/clock-Ab12.js"] }
 */
export function segmentPreloads(
	segments: readonly { routeId: string; data: Uint8Array }[],
	assets: AssetsManifest,
): Record<string, string[]> {
	const loaded = new Set(assets.clientEntryDeps.js);
	const preloads: Record<string, Set<string>> = {};
	for (const { routeId, data } of segments) {
		for (const row of new TextDecoder().decode(data).matchAll(IMPORT_ROW)) {
			const reference: unknown = JSON.parse(row.groups?.json ?? "[]");
			const key: unknown = Array.isArray(reference) ? reference[0] : undefined;
			const chunks = typeof key === "string" ? (assets.clientReferenceDeps[key]?.js ?? []) : [];
			for (const chunk of chunks) {
				if (!loaded.has(chunk)) {
					(preloads[routeId] ??= new Set()).add(chunk);
				}
			}
		}
	}
	return Object.fromEntries(Object.entries(preloads).map(([id, chunks]) => [id, [...chunks]]));
}
