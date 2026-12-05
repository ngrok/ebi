// The files of the client build that a document asks the browser for with its HTML (see `Preloads`).
import type { Preloads } from "../core/routes.js";

/** The fields of a chunk of the client bundle that the preloads read. */
export type ClientChunk = {
	fileName: string;
	name: string;
	isEntry: boolean;
	moduleIds: readonly string[];
	/** The module that a dynamic import of the chunk gives, when the chunk is the target of one. */
	facadeModuleId?: string | null | undefined;
	/** The file name of each chunk that this chunk imports statically. */
	imports: readonly string[];
	viteMetadata?: { importedCss?: ReadonlySet<string> } | undefined;
};

/** What a client route loads: the id of its module, and the hash in the id of its `prefetch` chunk. */
export type RouteModules = { module?: string | undefined; prefetch?: string | undefined };

/**
 * What the app's `experimental.renderBuiltUrl` returns for a file of the client build: a URL, or the
 * code of an expression that gives the URL when the server runs.
 */
type BuiltUrl = string | { relative?: boolean; runtime?: string } | undefined;

/**
 * The URL of each file of the client build, and the code of the module that holds the preloads.
 * Why `renderBuiltUrl`: plugin-rsc makes the URL of each other asset of a document with it, such
 * as for a CDN, and the browser reuses a preload only for the same URL. Without it, a URL is
 * `base` and the file name.
 *
 * @example
 * const urls = assetUrls({ base: "/" });
 * urls.code({ entry: [urls.url("assets/index-1a2b.js")], routes: {} });
 * // => 'export default {"entry":["/assets/index-1a2b.js"],"routes":{}}\n'
 */
export function assetUrls({
	base,
	renderBuiltUrl,
}: {
	base: string;
	renderBuiltUrl?:
		| ((
				file: string,
				context: { type: "asset"; hostType: "js"; ssr: true; hostId: string },
		  ) => BuiltUrl)
		| undefined;
}): { url: (file: string) => string; code: (preloads: Preloads) => string } {
	/**
	 * The code of each URL that only the running server knows, by the mark that stands for it in a
	 * list. Why a NUL in the mark: no URL has one, so no URL of the app is a mark.
	 */
	const runtimes = new Map<string, string>();
	/** The code of a list of URLs. Why not a replacement in the JSON: the code of the app and a route id can hold any text. */
	const list = (urls: readonly string[]): string =>
		`[${urls.map((url) => (runtimes.has(url) ? `(${runtimes.get(url) ?? ""})` : JSON.stringify(url))).join(",")}]`;
	return {
		url(file) {
			const built = renderBuiltUrl?.(file, {
				type: "asset",
				hostType: "js",
				ssr: true,
				hostId: "",
			});
			// Why `base` for an empty result: plugin-rsc does the same for each other asset of a document.
			if (typeof built === "string") {
				return built === "" ? base + file : built;
			}
			if (built?.runtime == null || built.runtime === "") {
				return base + file;
			}
			const mark = `\0ebi-runtime-url:${runtimes.size}`;
			runtimes.set(mark, built.runtime);
			return mark;
		},
		code(preloads) {
			// Why a computed key: `{"__proto__": value}` sets the prototype of the object, and gives it no
			// key, so a route with that id would have no files.
			const routes = Object.entries(preloads.routes).map(
				([id, files]) =>
					`[${JSON.stringify(id)}]:{"js":${list(files.js)},"css":${list(files.css)}}`,
			);
			return `export default {"entry":${list(preloads.entry)},"routes":{${routes.join(",")}}}\n`;
		},
	};
}

/** The chunks that a start chunk loads, and their styles, each in the order that the browser needs. */
type Loaded = { chunks: Set<ClientChunk>; styles: Set<string> };

/**
 * Adds a chunk and each chunk that it imports statically, at any depth, in the order of the
 * imports. The styles of a chunk go after those of the chunks that it imports, as Vite's own loader
 * of a dynamic import orders them. Why: a module's rule must override the rule of a module that it
 * imports, as it does after a navigation.
 */
function addWithImports(
	chunk: ClientChunk,
	byFile: ReadonlyMap<string, ClientChunk>,
	into: Loaded,
): Loaded {
	if (!into.chunks.has(chunk)) {
		into.chunks.add(chunk);
		for (const file of chunk.imports) {
			const imported = byFile.get(file);
			if (imported != null) {
				addWithImports(imported, byFile, into);
			}
		}
		for (const file of chunk.viteMetadata?.importedCss ?? []) {
			into.styles.add(file);
		}
	}
	return into;
}

/**
 * The preloads of a client bundle. `routes` has what each client route loads, by route id, and
 * `url` gives the URL of a file of the bundle. A module that the bundle does not hold gives no file.
 *
 * @example
 * preloadsOf({ chunks, url: (file) => `/${file}`, routes: new Map([["home", { module: "/app/home.tsx" }]]) });
 * // => { entry: ["/assets/index-1a2b.js"], routes: { home: { js: ["/assets/home-3c4d.js"], css: [] } } }
 */
export function preloadsOf({
	chunks,
	url,
	routes,
}: {
	chunks: readonly ClientChunk[];
	url: (file: string) => string;
	routes: ReadonlyMap<string, RouteModules>;
}): Preloads {
	const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
	const entryChunk = chunks.find((chunk) => chunk.isEntry && chunk.name === "index");
	const entry =
		entryChunk == null
			? new Set<ClientChunk>()
			: addWithImports(entryChunk, byFile, { chunks: new Set(), styles: new Set() }).chunks;
	return {
		entry: [...entry].map((chunk) => url(chunk.fileName)),
		routes: Object.fromEntries(
			[...routes].map(([id, { module, prefetch }]) => {
				const loaded: Loaded = { chunks: new Set(), styles: new Set() };
				const starts = [
					// Why the facade first: when two routes import one module, the bundler can give a
					// dynamic import a chunk of its own that holds no module and imports the module's
					// chunk. The router imports that chunk.
					module == null
						? undefined
						: (chunks.find((chunk) => chunk.facadeModuleId === module) ??
							chunks.find((chunk) => chunk.moduleIds.includes(module))),
					prefetch == null
						? undefined
						: chunks.find((chunk) =>
								chunk.moduleIds.some((item) => item.endsWith(`?ebi-prefetch=${prefetch}`)),
							),
				];
				for (const start of starts) {
					if (start != null) {
						addWithImports(start, byFile, loaded);
					}
				}
				return [
					id,
					{
						// Why not the entry's chunks: each document preloads them once, from `entry`.
						js: [...loaded.chunks]
							.filter((chunk) => !entry.has(chunk))
							.map((chunk) => url(chunk.fileName)),
						css: [...loaded.styles].map((file) => url(file)),
					},
				];
			}),
		),
	};
}
