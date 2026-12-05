// Typed paths, params, and search params. The types come from the app's route table through
// `Register`, so a link to a path that does not exist, a missing param, or a wrong search param
// fails the type check. No code generation step: the route table is the source.
import { EbiError } from "./errors.js";
import type { PageRoute, RouteDef } from "./routes.js";
import type { InferInput, InferOutput, StandardSchemaV1 } from "./standard-schema.js";

/**
 * The app's route table, for typed paths. Add it once, in the routes file.
 *
 * @example
 * declare module "@ngrok/ebi" {
 * 	interface Register {
 * 		routes: typeof routes;
 * 	}
 * }
 */
// oxlint-disable-next-line typescript/consistent-type-definitions, typescript/no-empty-interface, typescript/no-empty-object-type -- an app adds its routes by declaration merging, which only an empty interface allows.
export interface Register {}

type RegisteredRoutes = Register extends { routes: infer Routes } ? Routes : never;

/** The pages (not layouts) of a route table, as a union. */
type PagesOf<Routes> = Routes extends readonly (infer Item)[]
	? Item extends { readonly children: infer Children }
		? PagesOf<Children>
		: Item
	: never;

/** Each page of the registered route table. Without a `Register`, any page. */
export type RegisteredPage = [RegisteredRoutes] extends [never]
	? PageRoute<string, string, undefined>
	: PagesOf<RegisteredRoutes>;

/** A path pattern of the registered route table, such as `/endpoints/:endpointId`. */
export type RoutePath = RegisteredPage["path"];

/** A registered page id, such as `endpoint`. */
export type RouteId = RegisteredPage["id"];

type SegmentParam<Segment extends string> = Segment extends `:${infer Name}`
	? Name
	: Segment extends "*"
		? "*"
		: never;

/** The param names of a path pattern: `"/a/:b/:c"` gives `"b" | "c"`. */
export type ParamNames<Path extends string> = Path extends `${infer Head}/${infer Tail}`
	? SegmentParam<Head> | ParamNames<Tail>
	: SegmentParam<Path>;

/** The params of a path pattern, as a page reads them. */
export type PathParams<Path extends string> = string extends Path
	? Record<string, string>
	: Record<ParamNames<Path>, string>;

/** One search param value that a link may pass. `null` and `undefined` drop the param. */
export type SearchValue =
	| string
	| number
	| boolean
	| null
	| undefined
	| readonly (string | number | boolean)[];

/** Search params with no schema: each param once as a string, or more than once as an array. */
export type SearchRecord = Record<string, string | string[]>;

type PageAt<Path> = Extract<RegisteredPage, { readonly path: Path }>;

/**
 * The search schema of the page at `Path`. Why the wide-schema check: a page with no schema keeps
 * `RouteDef`'s `StandardSchemaV1`, whose output is `unknown`, so its search params read as raw.
 */
type SchemaOf<Path> = [PageAt<Path>] extends [never]
	? undefined
	: PageAt<Path> extends { readonly search?: infer Schema }
		? StandardSchemaV1 extends Schema
			? undefined
			: Schema
		: undefined;

/** The search params that a link to `Path` passes: the schema's input, else any values. */
export type SearchInput<Path> =
	SchemaOf<Path> extends StandardSchemaV1
		? InferInput<SchemaOf<Path>>
		: Record<string, SearchValue>;

/** The search params that the page at `Path` reads: the schema's output, else a `SearchRecord`. */
export type SearchOutput<Path> =
	SchemaOf<Path> extends StandardSchemaV1 ? InferOutput<SchemaOf<Path>> : SearchRecord;

type ParamsOption<Path extends string> = [ParamNames<Path>] extends [never]
	? { params?: undefined }
	: { params: Record<ParamNames<Path>, string | number> };

/** What a link to `Path` gives besides the path: its params, its search params, and a hash. */
export type HrefOptions<Path extends string> = ParamsOption<Path> & {
	search?: SearchInput<Path>;
	hash?: string;
};

/** The options as a rest parameter: optional when no field is required. */
export type HrefRest<Path extends string> =
	Record<string, never> extends HrefOptions<Path>
		? [options?: HrefOptions<Path>]
		: [options: HrefOptions<Path>];

function searchItem(item: unknown): string | null {
	if (item == null) {
		return null;
	}
	if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
		return String(item);
	}
	return JSON.stringify(item);
}

/** Writes search params as a query string, with no `?`. Arrays repeat the param. */
export function searchString(search: unknown): string {
	if (typeof search !== "object" || search == null) {
		return "";
	}
	const params = new URLSearchParams();
	for (const [name, value] of Object.entries(search)) {
		const items: unknown[] = Array.isArray(value) ? value : [value];
		for (const item of items.map((entry) => searchItem(entry))) {
			if (item != null) {
				params.append(name, item);
			}
		}
	}
	return params.toString();
}

/** What `buildHref` reads. `Link` and `href` check it against the route table first. */
type UntypedHrefOptions = {
	params?: Readonly<Record<string, string | number>> | undefined;
	search?: unknown;
	hash?: string | undefined;
};

/** `href` with no types, for code that already checked the options, such as `Link`. */
export function buildHref(path: string, options: UntypedHrefOptions = {}): string {
	const params = options.params ?? {};
	const filled = path
		.split("/")
		.map((part) => {
			if (part === "*") {
				return String(params["*"] ?? "")
					.split("/")
					.map((segment) => encodeURIComponent(segment))
					.join("/");
			}
			if (!part.startsWith(":")) {
				return part;
			}
			const value = params[part.slice(1)];
			if (value == null) {
				throw new EbiError({
					code: "EBI_HREF_PARAM_MISSING",
					detail: `\`${part}\` in \`${path}\``,
				});
			}
			return encodeURIComponent(String(value));
		})
		.join("/");
	const query = searchString(options.search);
	const hash =
		options.hash == null || options.hash === "" ? "" : `#${options.hash.replace(/^#/u, "")}`;
	return `${filled === "" ? "/" : filled}${query === "" ? "" : `?${query}`}${hash}`;
}

/**
 * The URL of a page, from its path pattern, params, search params, and hash. TypeScript checks the
 * path against the registered route table, and the params and search params against the page.
 *
 * @example
 * href("/endpoints/:endpointId", { params: { endpointId: "ep_1" }, search: { tab: "logs" } });
 * // => "/endpoints/ep_1?tab=logs"
 */
export function href<const Path extends RoutePath>(path: Path, ...rest: HrefRest<Path>): string {
	return buildHref(path, rest[0]);
}

/**
 * Reads a query string as a `SearchRecord`: a param that repeats becomes an array. Why a `Map`
 * first: a param can have the name of an `Object.prototype` member, such as `constructor` or
 * `__proto__`, and a read of that name from an object gives the inherited member, not a value.
 *
 * @example
 * searchRecord("?tag=a&tag=b&page=2"); // => { tag: ["a", "b"], page: "2" }
 */
export function searchRecord(search: string | URLSearchParams): SearchRecord {
	const found = new Map<string, string | string[]>();
	for (const [name, value] of new URLSearchParams(search)) {
		const previous = found.get(name);
		if (previous == null) {
			found.set(name, value);
		} else if (Array.isArray(previous)) {
			// Why `push`: a copy for each value makes a param that repeats cost quadratic time.
			previous.push(value);
		} else {
			found.set(name, [previous, value]);
		}
	}
	return Object.fromEntries(found);
}

/**
 * The search params of a page: validated by its `search` schema, else as a `SearchRecord`.
 * A schema must validate at once; an async schema throws `EBI_SEARCH_ASYNC`.
 */
export function routeSearch(route: RouteDef, search: string | URLSearchParams): unknown {
	const record = searchRecord(search);
	if (route.search == null) {
		return record;
	}
	const result = route.search["~standard"].validate(record);
	if (result instanceof Promise) {
		throw new EbiError({ code: "EBI_SEARCH_ASYNC", detail: `route \`${route.id}\`` });
	}
	if (result.issues != null) {
		const issues = result.issues.map((issue) => issue.message).join("; ");
		// Why the issues on the error: a route error boundary gets them as the data of a 400 response.
		throw Object.assign(
			new EbiError({ code: "EBI_SEARCH_INVALID", detail: `route \`${route.id}\`: ${issues}` }),
			{ issues: result.issues.map((issue) => ({ message: issue.message })) },
		);
	}
	return result.value;
}
