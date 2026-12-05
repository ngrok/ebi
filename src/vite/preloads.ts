// The files of the client build that a document asks the browser for with its HTML (see `Preloads`).
import type { Preloads } from "../core/routes.js";

/** The fields of a chunk of the client bundle that the preloads read. */
export type ClientChunk = {
	fileName: string;
	name: string;
	isEntry: boolean;
	moduleIds: readonly string[];
	/** The file name of each chunk that this chunk imports statically. */
	imports: readonly string[];
	viteMetadata?: { importedCss?: ReadonlySet<string> } | undefined;
};

/** What a client route loads: the id of its module, and the hash in the id of its `prefetch` chunk. */
export type RouteModules = { module?: string | undefined; prefetch?: string | undefined };

/** A chunk and each chunk that it imports statically, at any depth, in the order of the imports. */
function withImports(
	chunk: ClientChunk,
	byFile: ReadonlyMap<string, ClientChunk>,
	seen = new Set<ClientChunk>(),
): Set<ClientChunk> {
	if (!seen.has(chunk)) {
		seen.add(chunk);
		for (const file of chunk.imports) {
			const imported = byFile.get(file);
			if (imported != null) {
				withImports(imported, byFile, seen);
			}
		}
	}
	return seen;
}

/**
 * The preloads of a client bundle. `routes` has what each client route loads, by route id, and
 * `base` is the URL of the bundle's directory. A module that the bundle does not hold gives no file.
 *
 * @example
 * preloadsOf({ chunks, base: "/", routes: new Map([["home", { module: "/app/home.tsx" }]]) });
 * // => { entry: ["/assets/index-1a2b.js"], routes: { home: { js: ["/assets/home-3c4d.js"], css: [] } } }
 */
export function preloadsOf({
	chunks,
	base,
	routes,
}: {
	chunks: readonly ClientChunk[];
	base: string;
	routes: ReadonlyMap<string, RouteModules>;
}): Preloads {
	const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
	const entryChunk = chunks.find((chunk) => chunk.isEntry && chunk.name === "index");
	const entry = entryChunk == null ? new Set<ClientChunk>() : withImports(entryChunk, byFile);
	const url = (file: string): string => base + file;
	return {
		entry: [...entry].map((chunk) => url(chunk.fileName)),
		routes: Object.fromEntries(
			[...routes].map(([id, { module, prefetch }]) => {
				const loaded = new Set<ClientChunk>();
				const starts = [
					module == null ? undefined : chunks.find((chunk) => chunk.moduleIds.includes(module)),
					prefetch == null
						? undefined
						: chunks.find((chunk) =>
								chunk.moduleIds.some((item) => item.endsWith(`?ebi-prefetch=${prefetch}`)),
							),
				];
				for (const start of starts) {
					if (start != null) {
						withImports(start, byFile, loaded);
					}
				}
				const css = new Set<string>();
				for (const chunk of loaded) {
					for (const file of chunk.viteMetadata?.importedCss ?? []) {
						css.add(file);
					}
				}
				return [
					id,
					{
						// Why not the entry's chunks: each document preloads them once, from `entry`.
						js: [...loaded]
							.filter((chunk) => !entry.has(chunk))
							.map((chunk) => url(chunk.fileName)),
						css: [...css].map((file) => url(file)),
					},
				];
			}),
		),
	};
}
