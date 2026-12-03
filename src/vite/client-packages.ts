// The client prebundle settings for packages with client components, such as `@ngrok/mantle`.
//
// Why: plugin-rsc gives a client component in `node_modules` to the browser in one of two ways. A
// `"use client"` entry that the server imports by its package name goes through the prebundle, as
// the browser's own imports of it do. A `"use client"` file inside a package, such as a shared
// chunk that an entry re-exports, is served from its file. If the browser also imports that package
// from the prebundle, the page has two copies of the package and of each React context in it.
// plugin-rsc only warns about this ("client component dependency is inconsistently optimized"), and
// it has no option to fix it, so the `ebi` plugin keeps each such package out of the client
// prebundle. The bare imports of the package's files go in the prebundle instead, such as a
// CommonJS module that the browser cannot load from its file.
import fs from "node:fs";
import path from "node:path";

const USE_CLIENT = /^(?:\s|\/\/[^\n]*\n|\/\*[^]*?\*\/)*["']use client["']/u;
const BARE_IMPORT =
	/(?:\bfrom|\bimport)\s*["'](?<specifier>(?:@[\w.-]+\/)?\w[\w.-]*(?:\/[\w.@/-]*)?)["']/gu;
/** Packages that plugin-react and plugin-rsc put in the prebundle already. */
const PREBUNDLED = new Set(["react", "react-dom"]);
const CACHE_FILE = "node_modules/.vite/ebi-client-packages.json";

/** The bare imports of each client package, or `null` for another package, by directory and version. */
type ScanCache = Record<string, string[] | null>;

/** The directory of a package as Node resolves it from a directory, or `undefined`. */
function packageDirectory(name: string, from: string): string | undefined {
	for (let directory = from; ; directory = path.dirname(directory)) {
		const candidate = path.join(directory, "node_modules", name);
		if (fs.existsSync(path.join(candidate, "package.json"))) {
			return fs.realpathSync(candidate);
		}
		if (path.dirname(directory) === directory) {
			return undefined;
		}
	}
}

function packageName(specifier: string): string {
	const parts = specifier.split("/");
	return (specifier.startsWith("@") ? parts.slice(0, 2) : parts.slice(0, 1)).join("/");
}

function readJson(file: string): unknown {
	return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** A field of a parsed `package.json` file, or `undefined`. */
function field(manifest: unknown, name: string): unknown {
	return typeof manifest === "object" && manifest != null ? Reflect.get(manifest, name) : undefined;
}

/** The names in the dependency fields of a parsed `package.json` file. */
function dependencyNames(manifest: unknown, fields: readonly string[]): string[] {
	return fields.flatMap((name) => {
		const value = field(manifest, name);
		return typeof value === "object" && value != null ? Object.keys(value) : [];
	});
}

/** Each JavaScript file of a package, without its own `node_modules`. */
function sourceFiles(directory: string): string[] {
	return fs
		.readdirSync(directory, { recursive: true, withFileTypes: true })
		.filter(
			(entry) =>
				entry.isFile() &&
				/\.m?js$/u.test(entry.name) &&
				!path.relative(directory, entry.parentPath).split(path.sep).includes("node_modules"),
		)
		.map((entry) => path.join(entry.parentPath, entry.name));
}

/** The first bytes of a file, where a directive must be. */
function fileStart(file: string): string {
	const handle = fs.openSync(file, "r");
	try {
		const buffer = Buffer.alloc(512);
		return buffer.toString("utf8", 0, fs.readSync(handle, buffer, 0, buffer.length, 0));
	} finally {
		fs.closeSync(handle);
	}
}

/** The bare imports of a package with a `"use client"` file, or `null` for another package. */
function scanPackage(directory: string): string[] | null {
	const files = sourceFiles(directory);
	// Why only the start of each file: the directive comes first, and a large package such as
	// phosphor has thousands of files with none.
	if (!files.some((file) => USE_CLIENT.test(fileStart(file)))) {
		return null;
	}
	const imports = files.flatMap((file) =>
		[...fs.readFileSync(file, "utf8").matchAll(BARE_IMPORT)].map(
			(match) => match.groups?.specifier ?? "",
		),
	);
	return [...new Set(imports)].toSorted();
}

type ClientPackage = { name: string; directory: string; imports: string[] };

/** A dependency with a `"use client"` file, with the bare imports of its files, or `undefined`. */
function clientPackage(name: string, root: string, cache: ScanCache): ClientPackage | undefined {
	const directory = packageDirectory(name, root);
	if (directory == null || PREBUNDLED.has(name)) {
		return undefined;
	}
	const manifest = readJson(path.join(directory, "package.json"));
	// Only a React package can have client components; this skips most packages at once.
	if (!dependencyNames(manifest, ["dependencies", "peerDependencies"]).includes("react")) {
		return undefined;
	}
	// Why no cache for a linked package, such as a workspace one: its files change, not its version.
	const installed = directory.includes(`${path.sep}node_modules${path.sep}`);
	const key = `${directory}@${String(field(manifest, "version"))}`;
	const imports = installed && Object.hasOwn(cache, key) ? cache[key] : scanPackage(directory);
	if (installed) {
		cache[key] = imports ?? null;
	}
	return imports == null ? undefined : { name, directory, imports };
}

/**
 * Finds each dependency of the app that has a `"use client"` file, and returns the client
 * `optimizeDeps` lists for them. It keeps each package's result in the app's Vite cache directory.
 *
 * @example
 * clientPackageOptimizeDeps("/app"); // => { exclude: ["@ngrok/mantle"], include: ["@ngrok/mantle > uqr", …] }
 */
export function clientPackageOptimizeDeps(root: string): { exclude: string[]; include: string[] } {
	let appDirectory = root;
	while (!fs.existsSync(path.join(appDirectory, "package.json"))) {
		if (path.dirname(appDirectory) === appDirectory) {
			return { exclude: [], include: [] };
		}
		appDirectory = path.dirname(appDirectory);
	}
	const cacheFile = path.join(appDirectory, CACHE_FILE);
	const cached: unknown = fs.existsSync(cacheFile) ? readJson(cacheFile) : {};
	const cache: ScanCache = typeof cached === "object" && cached != null ? { ...cached } : {};
	const found = dependencyNames(readJson(path.join(appDirectory, "package.json")), [
		"dependencies",
		"devDependencies",
	])
		.map((name) => clientPackage(name, root, cache))
		.filter((candidate) => candidate != null);
	fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
	fs.writeFileSync(cacheFile, JSON.stringify(cache));
	const excluded = new Set(found.map(({ name }) => name));
	const include = found.flatMap(({ name, directory, imports }) =>
		imports
			// A match inside a string can look like an import, so each one must resolve to a package.
			.filter((specifier) => {
				const dependency = packageName(specifier);
				return (
					dependency !== name &&
					!PREBUNDLED.has(dependency) &&
					!excluded.has(dependency) &&
					packageDirectory(dependency, directory) != null
				);
			})
			.map((specifier) => `${name} > ${specifier}`),
	);
	return { exclude: [...excluded], include };
}
