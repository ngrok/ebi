// React Router's pure path helpers, for code shared with React Router apps. Each one ports React
// Router 8.5.3's algorithm, so a shared package gets the same route, params, and pathnames. Why a
// module of its own: a unit test reads it with no router, and a page that does not import it ships
// none of it.
// React Router's MIT notice is in LICENSE.
// Why React Router's own types: shared code passes its route objects, callbacks and all, so only the
// upstream declarations fit both ways. They are type-only; `react-router` is an optional peer.
import type {
	Location,
	ParamParseKey,
	PathMatch,
	PathPattern,
	RouteMatch,
	RouteObject,
} from "react-router";

export type {
	//,
	Location,
	ParamParseKey,
	Params,
	PathMatch,
	PathPattern,
	RouteMatch,
	RouteObject,
} from "react-router";

/** A path split into its parts, as React Router's `Path`. A part that the path lacks is absent. */
export type ParsedPath = { pathname?: string; search?: string; hash?: string };

/** The fields of a route that the matcher reads. React Router's route objects fit it. */
type MatchableRoute = {
	path?: string | undefined;
	index?: boolean | undefined;
	caseSensitive?: boolean | undefined;
	children?: readonly MatchableRoute[] | undefined;
};

/** A match that the matcher builds, before the public signature names its route type. */
type Matched<Route> = {
	params: Record<string, string | undefined>;
	pathname: string;
	pathnameBase: string;
	route: Route;
};

/**
 * Splits a path into its pathname, search, and hash, as React Router's `parsePath`.
 *
 * @example
 * parsePath("/domains?q=a#top"); // => { pathname: "/domains", search: "?q=a", hash: "#top" }
 */
export function parsePath(path: string): ParsedPath {
	const parsed: ParsedPath = {};
	let rest = path;
	const hashAt = rest.indexOf("#");
	if (hashAt !== -1) {
		parsed.hash = rest.slice(hashAt);
		rest = rest.slice(0, hashAt);
	}
	const searchAt = rest.indexOf("?");
	if (searchAt !== -1) {
		parsed.search = rest.slice(searchAt);
		rest = rest.slice(0, searchAt);
	}
	if (rest !== "") {
		parsed.pathname = rest;
	}
	return parsed;
}

type CompiledParam = { name: string; optional: boolean };
type Compiled = { matcher: RegExp; params: CompiledParam[] };

/** One route of a branch: its pattern relative to its parent, and its place among its siblings. */
type Meta<Route> = {
	relativePath: string;
	caseSensitive: boolean;
	childrenIndex: number;
	route: Route;
};

type Branch<Route> = {
	path: string;
	score: number;
	routes: { meta: Meta<Route>; compiled: Compiled }[];
};

const MAX_OPTIONAL_SEGMENTS = 12;
const PARAM = /^:[\w-]+$/u;
const PARTIAL_PARAM = /^:[\w-]+/u;
const PATH_PARAM = /\/:(?<name>[\w-]+)(?<optional>\?)?/gu;

function joinPaths(paths: readonly string[]): string {
	return paths.join("/").replaceAll(/[\\/]{2,}/gu, "/");
}

function removeTrailingSlash(path: string, minLength = 0): string {
	let end = path.length;
	while (end > minLength && path.codePointAt(end - 1) === 47) {
		end -= 1;
	}
	return path.slice(0, end);
}

function normalizePathname(pathname: string): string {
	return removeTrailingSlash(pathname).replace(/^\/*/u, "/");
}

/**
 * Each path that a pattern with optional parts stands for, as React Router expands it: `a/:b?/c` is
 * `a/:b/c` and `a/c`. Why: each one ranks on its own.
 */
function explode(path: string): string[] {
	const [first = "", ...rest] = path.split("/");
	const optional = first.endsWith("?");
	const required = first.replace(/\?$/u, "");
	if (rest.length === 0) {
		return optional ? [required, ""] : [required];
	}
	const tails = explode(rest.join("/"));
	const result = tails.map((tail) => (tail === "" ? required : `${required}/${tail}`));
	if (optional) {
		result.push(...tails);
	}
	return result.map((item) => (path.startsWith("/") && item === "" ? "/" : item));
}

/**
 * React Router's rank: a static part beats a partial param (`:name.json`), which beats a param, which
 * beats a splat. An index route wins a tie.
 */
function score(path: string, { index }: { index: boolean }): number {
	const parts = path.split("/");
	let total = parts.length + (parts.includes("*") ? -2 : 0) + (index ? 2 : 0);
	for (const part of parts) {
		total += partScore(part);
	}
	return total;
}

function partScore(part: string): number {
	if (part === "*") {
		return 0;
	}
	if (PARAM.test(part)) {
		return 3;
	}
	if (PARTIAL_PARAM.test(part)) {
		return 3.5;
	}
	return part === "" ? 1 : 10;
}

/** Of two branches with one rank under the same parents, the sibling declared first wins. */
function compareIndexes(a: readonly number[], b: readonly number[]): number {
	const same = a.length === b.length && a.slice(0, -1).every((item, at) => item === b[at]);
	return same ? (a.at(-1) ?? 0) - (b.at(-1) ?? 0) : 0;
}

/** A pattern as React Router compiles it: one regular expression, and the params in its groups. */
function compilePath(
	path: string,
	{ caseSensitive, end }: { caseSensitive: boolean; end: boolean },
): Compiled {
	if (path !== "*" && path.endsWith("*") && !path.endsWith("/*")) {
		const fixed = path.replace(/\*$/u, "/*");
		// oxlint-disable-next-line no-console -- React Router warns here too, so shared code sees the same message.
		console.warn(
			`Route path "${path}" will be treated as if it were "${fixed}" because the \`*\` character must always follow a \`/\` in the pattern. To get rid of this warning, please change the route path to "${fixed}".`,
		);
	}
	const params: CompiledParam[] = [];
	const escaped = path
		.replace(/\/*\*?$/u, "")
		.replace(/^\/*/u, "/")
		.replaceAll(/[\\.*+^${}|()[\]]/gu, String.raw`\$&`);
	let source = "^";
	let last = 0;
	for (const found of escaped.matchAll(PATH_PARAM)) {
		const { name = "", optional } = found.groups ?? {};
		params.push({ name, optional: optional != null });
		const next = escaped.charAt(found.index + found[0].length);
		let group = String.raw`/([^\/]+)`;
		if (optional != null) {
			group = next !== "" && next !== "/" ? String.raw`/([^\/]*)` : String.raw`(?:/([^\/]*))?`;
		}
		source += escaped.slice(last, found.index) + group;
		last = found.index + found[0].length;
	}
	source = (source + escaped.slice(last)).replaceAll(
		/\/(?<part>(?:[^/?()[\]*^\\]|\\.)+)\?(?=\/|$|\()/gu,
		"(?:/$<part>)?",
	);
	if (path.endsWith("*")) {
		params.push({ name: "*", optional: false });
		source += path === "*" || path === "/*" ? "(.*)$" : String.raw`(?:\/(.+)|\/*)$`;
	} else if (end) {
		source += String.raw`\/*$`;
	} else if (path !== "" && path !== "/") {
		source += String.raw`(?:(?=\/|$))`;
	}
	// Why no `u` flag: React Router compiles without it, and the flag changes which escapes and case
	// folds a pattern allows.
	// oxlint-disable-next-line require-unicode-regexp -- React Router compiles the pattern without the flag.
	return { matcher: new RegExp(source, caseSensitive ? undefined : "i"), params };
}

function execPath(
	pattern: PathPattern,
	pathname: string,
	{ matcher, params: compiled }: Compiled,
): PathMatch | null {
	const match = matcher.exec(pathname);
	if (match == null) {
		return null;
	}
	const [matched] = match;
	let pathnameBase = removeTrailingSlash(matched, 1);
	const params: Record<string, string | undefined> = {};
	for (const [at, { name, optional }] of compiled.entries()) {
		const value = match[at + 1] ?? "";
		if (name === "*") {
			pathnameBase = removeTrailingSlash(matched.slice(0, matched.length - value.length), 1);
		}
		params[name] = optional && value === "" ? undefined : value.replaceAll("%2F", "/");
	}
	return { params, pathname: matched, pathnameBase, pattern };
}

/**
 * Matches a pattern to a pathname, as React Router's `matchPath`. A string pattern matches the whole
 * pathname, case-insensitively.
 *
 * @example
 * matchPath("/users/:id", "/users/7")?.params.id; // => "7"
 */
export function matchPath<Path extends string>(
	pattern: PathPattern<Path> | Path,
	pathname: string,
): PathMatch<ParamParseKey<Path>> | null {
	const object: PathPattern =
		typeof pattern === "string" ? { path: pattern, caseSensitive: false, end: true } : pattern;
	if (object.path.split("?").length - 1 > MAX_OPTIONAL_SEGMENTS) {
		throw new Error(
			`Path pattern ${JSON.stringify(object.path)} exceeds the limit of ${MAX_OPTIONAL_SEGMENTS} optional segments.`,
		);
	}
	const compiled = compilePath(object.path, {
		caseSensitive: object.caseSensitive === true,
		end: object.end ?? true,
	});
	return execPath(object, pathname, compiled);
}

/**
 * Decodes each segment of a pathname, and keeps an encoded slash encoded, so it stays in one segment.
 * A malformed escape leaves the whole pathname as it is, as in React Router.
 */
export function decodePath(value: string): string {
	try {
		return value
			.split("/")
			.map((segment) => decodeURIComponent(segment).replaceAll("/", "%2F"))
			.join("/");
	} catch (error) {
		// oxlint-disable-next-line no-console -- React Router warns here too, so shared code sees the same message.
		console.warn(
			`The URL path "${value}" could not be decoded because it is a malformed URL segment. This is probably due to a bad percent encoding (${String(error)}).`,
		);
		return value;
	}
}

function stripBasename(pathname: string, basename: string): string | null {
	if (basename === "/") {
		return pathname;
	}
	if (!pathname.toLowerCase().startsWith(basename.toLowerCase())) {
		return null;
	}
	const start = basename.endsWith("/") ? basename.length - 1 : basename.length;
	const next = pathname.charAt(start);
	if (next !== "" && next !== "/") {
		return null;
	}
	return pathname.slice(start) || "/";
}

type Parent<Route> = { path: string; metas: Meta<Route>[]; optional: boolean };

function flatten<Route extends MatchableRoute>(
	routes: readonly Route[],
	outer: Parent<Route>,
	branches: Branch<Route>[],
): void {
	// Why `forEach`: it skips a hole in a sparse array, as in React Router.
	// oxlint-disable-next-line unicorn/no-array-for-each -- a `for...of` loop visits each hole as `undefined`.
	routes.forEach((route, childrenIndex) => {
		const exploded = route.path != null && route.path !== "" && route.path.includes("?");
		for (const relative of exploded ? explode(route.path ?? "") : [route.path ?? ""]) {
			const meta = {
				relativePath: relative,
				caseSensitive: route.caseSensitive === true,
				childrenIndex,
				route,
			};
			visit(meta, { ...outer, optional: outer.optional || exploded }, branches);
		}
	});
}

function visit<Route extends MatchableRoute>(
	meta: Meta<Route>,
	outer: Parent<Route>,
	branches: Branch<Route>[],
): void {
	const { route } = meta;
	if (meta.relativePath.startsWith("/")) {
		if (!meta.relativePath.startsWith(outer.path)) {
			// Why: one expansion of an optional parent may not fit the child; another one does.
			if (outer.optional) {
				return;
			}
			throw new Error(
				`Absolute route path "${meta.relativePath}" nested under path "${outer.path}" is not valid. An absolute child route path must start with the combined path of all its parent routes.`,
			);
		}
		meta.relativePath = meta.relativePath.slice(outer.path.length);
	}
	const path = joinPaths([outer.path, meta.relativePath]);
	const metas = [...outer.metas, meta];
	if (route.children != null && route.children.length > 0) {
		if (route.index === true) {
			throw new Error(
				`Index routes must not have child routes. Please remove all child routes from route path "${path}".`,
			);
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React Router types each route of the tree as the root's route type too.
		flatten(route.children as readonly Route[], { ...outer, path, metas }, branches);
	}
	if (route.path == null && route.index !== true) {
		return;
	}
	branches.push({
		path,
		score: score(path, { index: route.index === true }),
		// Why compiled for each branch: a route is the end of one branch and a parent in others.
		routes: metas.map((step, at) => ({
			meta: step,
			compiled: compilePath(step.relativePath, {
				caseSensitive: step.caseSensitive,
				end: at === metas.length - 1,
			}),
		})),
	});
}

function matchBranch<Route extends MatchableRoute>(
	branch: Branch<Route>,
	pathname: string,
): Matched<Route>[] | null {
	const params: Record<string, string | undefined> = {};
	const matches: Matched<Route>[] = [];
	let matchedPathname = "/";
	for (const [at, { meta, compiled }] of branch.routes.entries()) {
		const remaining =
			matchedPathname === "/" ? pathname : pathname.slice(matchedPathname.length) || "/";
		const pattern = {
			path: meta.relativePath,
			caseSensitive: meta.caseSensitive,
			end: at === branch.routes.length - 1,
		};
		const match = execPath(pattern, remaining, compiled);
		if (match == null) {
			return null;
		}
		Object.assign(params, match.params);
		matches.push({
			// Why one object: React Router gives each match the params of the whole chain.
			params,
			pathname: joinPaths([matchedPathname, match.pathname]),
			pathnameBase: normalizePathname(joinPaths([matchedPathname, match.pathnameBase])),
			route: meta.route,
		});
		if (match.pathnameBase !== "/") {
			matchedPathname = joinPaths([matchedPathname, match.pathnameBase]);
		}
	}
	return matches;
}

/**
 * Matches a location to a React Router route tree, as React Router's `matchRoutes`: the chain from
 * the root to the best-ranked route, or `null`. It throws on a tree that React Router rejects, such
 * as an index route with children.
 *
 * @example
 * matchRoutes(routes, "/domains/rd_1")?.at(-1)?.route.id;
 */
export function matchRoutes<RouteObjectType extends RouteObject = RouteObject>(
	routes: RouteObjectType[],
	locationArg: Partial<Location> | string,
	basename = "/",
): RouteMatch<string, RouteObjectType>[] | null {
	const at = typeof locationArg === "string" ? parsePath(locationArg) : locationArg;
	const pathname = stripBasename(at.pathname || "/", basename);
	if (pathname == null) {
		return null;
	}
	const branches: Branch<RouteObjectType>[] = [];
	flatten(routes, { path: "", metas: [], optional: false }, branches);
	branches.sort((a, b) =>
		a.score === b.score
			? compareIndexes(
					a.routes.map(({ meta }) => meta.childrenIndex),
					b.routes.map(({ meta }) => meta.childrenIndex),
				)
			: b.score - a.score,
	);
	const decoded = decodePath(pathname);
	for (const branch of branches) {
		const matches = matchBranch(branch, decoded);
		if (matches != null) {
			return matches;
		}
	}
	return null;
}
