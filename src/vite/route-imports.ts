// Drops the route modules of the other side from the routes file, so they never reach a bundle.
// The rsc build keeps `server` imports and drops `client` imports; the ssr and client builds do the
// opposite. `true` keeps the fact that the route has that module.
//
// Why a syntax tree and not a regex: an import path can hold `)`, as in `routes/_void(0)/x.tsx`,
// and a regex that stops at the first `)` cuts the call in half.
// Why only the options of `route`, `layout`, and `resource`: another object in the file can have a
// `server` or `client` key, such as a label map, and it is not a route.
// Why options that this file cannot see pass: a spread or an options variable from another module
// has no syntax here. `assertDropped` checks the loaded table in the server environments instead.
import { parseSync } from "vite";

import { EbiError } from "../core/errors.js";

type Node = Record<string, unknown> & { type: string; start: number; end: number };

/** The index of the options argument of each route function. */
const OPTIONS_ARGUMENT: Record<string, number> = { route: 2, layout: 1, resource: 2 };

function isNode(value: unknown): value is Node {
	return (
		typeof value === "object" && value != null && typeof Reflect.get(value, "type") === "string"
	);
}

/** The expression inside parentheses and TypeScript-only wrappers, such as `as` and `satisfies`. */
function unwrap(node: unknown): unknown {
	let current = node;
	while (
		isNode(current) &&
		(current.type === "ParenthesizedExpression" ||
			current.type === "TSAsExpression" ||
			current.type === "TSSatisfiesExpression" ||
			current.type === "TSNonNullExpression")
	) {
		current = current.expression;
	}
	return current;
}

/** A string that the source spells out: a string literal, or a template with no `${}`. */
function staticString(node: unknown): string | undefined {
	if (!isNode(node)) {
		return undefined;
	}
	if (node.type === "Literal" && typeof node.value === "string") {
		return node.value;
	}
	if (
		node.type === "TemplateLiteral" &&
		Array.isArray(node.expressions) &&
		node.expressions.length === 0 &&
		Array.isArray(node.quasis)
	) {
		const quasi: unknown = node.quasis[0];
		const value: unknown = isNode(quasi) ? quasi.value : undefined;
		const cooked: unknown =
			typeof value === "object" && value != null ? Reflect.get(value, "cooked") : undefined;
		return typeof cooked === "string" ? cooked : undefined;
	}
	return undefined;
}

/** Whether a node is `() => import("./file")`: no params, and an import of a file the source names. */
function isLazyImport(node: unknown): boolean {
	const arrow = unwrap(node);
	if (!isNode(arrow) || arrow.type !== "ArrowFunctionExpression") {
		return false;
	}
	const body = unwrap(arrow.body);
	return (
		Array.isArray(arrow.params) &&
		arrow.params.length === 0 &&
		isNode(body) &&
		body.type === "ImportExpression" &&
		staticString(body.source) != null
	);
}

/** The key of a property, or `null` for a computed key that the source does not spell out. */
function keyName(property: Node): string | null {
	if (property.computed !== true && isNode(property.key) && property.key.type === "Identifier") {
		return typeof property.key.name === "string" ? property.key.name : null;
	}
	return staticString(property.key) ?? null;
}

/** The local names of `route`, `layout`, and `resource`, from the file's imports. */
function routeFunctions(program: Node): Map<string, number> {
	const names = new Map<string, number>();
	const statements: unknown[] = Array.isArray(program.body) ? program.body : [];
	const imports = statements.filter(
		(statement): statement is Node => isNode(statement) && statement.type === "ImportDeclaration",
	);
	for (const statement of imports) {
		const all: unknown[] = Array.isArray(statement.specifiers) ? statement.specifiers : [];
		const specifiers = all.filter(
			(specifier): specifier is Node => isNode(specifier) && specifier.type === "ImportSpecifier",
		);
		for (const specifier of specifiers) {
			const imported = isNode(specifier.imported)
				? (Reflect.get(specifier.imported, "name") ?? staticString(specifier.imported))
				: undefined;
			const local = isNode(specifier.local) ? specifier.local.name : undefined;
			const index = typeof imported === "string" ? OPTIONS_ARGUMENT[imported] : undefined;
			if (index != null && typeof local === "string") {
				names.set(local, index);
			}
		}
	}
	return names;
}

type Walk = { code: string; filename: string; drop: string; names: Map<string, number> };

function fail(walk: Walk, node: Node, why: string): never {
	throw new EbiError({
		code: "EBI_ROUTE_IMPORT_FORM",
		detail: `${walk.filename}: ${why}: \`${walk.code.slice(node.start, node.end)}\``,
	});
}

/** Checks one options object, and collects the range of each import to drop. */
function checkOptions(options: Node, walk: Walk, ranges: Node[]): void {
	const all: unknown[] = Array.isArray(options.properties) ? options.properties : [];
	// Why a spread passes: this file has no syntax for it, and `assertDropped` checks it at load.
	const properties = all.filter(
		(property): property is Node => isNode(property) && property.type === "Property",
	);
	for (const property of properties) {
		const name = keyName(property);
		if (name == null) {
			fail(walk, property, "a computed key in route options");
		}
		if (name === "server" || name === "client") {
			const { value } = property;
			if (!isNode(value) || !isLazyImport(value)) {
				fail(
					walk,
					isNode(value) ? value : property,
					`\`${name}\` is not \`() => import("./file")\``,
				);
			}
			if (name === walk.drop) {
				ranges.push(value);
			}
		}
	}
}

function visit(node: unknown, walk: Walk, ranges: Node[]): void {
	if (Array.isArray(node)) {
		for (const child of node) {
			visit(child, walk, ranges);
		}
		return;
	}
	if (!isNode(node)) {
		return;
	}
	if (node.type === "CallExpression" && isNode(node.callee) && node.callee.type === "Identifier") {
		const index = walk.names.get(String(node.callee.name));
		const options =
			index == null || !Array.isArray(node.arguments) ? undefined : unwrap(node.arguments[index]);
		if (isNode(options) && options.type === "ObjectExpression") {
			checkOptions(options, walk, ranges);
		}
	}
	for (const [field, child] of Object.entries(node)) {
		if (field !== "type" && typeof child === "object") {
			visit(child, walk, ranges);
		}
	}
}

/**
 * The routes file with each `drop: () => import(...)` in route options replaced by `drop: true`.
 * Throws `EBI_ROUTE_IMPORT_FORM` for a `server` or `client` option of another form. Each replacement
 * keeps the length and the line breaks of the code that it replaces, so the positions of all other
 * code stay the same and the file needs no new source map.
 *
 * @example
 * dropRouteImports('import { route } from "@ngrok/ebi";\nroute("a", "/a", { client: () => import("./a(1).tsx") })', { drop: "client", filename: "routes.ts" });
 * // => the same code with `client: true` and spaces where the import was
 */
export function dropRouteImports(
	code: string,
	{ drop, filename }: { drop: "server" | "client"; filename: string },
): string {
	const parsed = parseSync(filename, code, { lang: /\.[cm]?tsx$/u.test(filename) ? "tsx" : "ts" });
	const [error] = parsed.errors;
	if (error != null) {
		throw new SyntaxError(`${filename}: ${error.codeframe ?? error.message}`);
	}
	const { program } = parsed;
	if (!isNode(program)) {
		return code;
	}
	const names = routeFunctions(program);
	if (names.size === 0) {
		return code;
	}
	const ranges: Node[] = [];
	visit(program, { code, filename, drop, names }, ranges);
	if (ranges.length === 0) {
		return code;
	}
	const parts: string[] = [];
	let at = 0;
	for (const { start, end } of ranges.toSorted((first, second) => first.start - second.start)) {
		const blank = code.slice(start + 4, end).replaceAll(/[^\n\r]/gu, " ");
		parts.push(code.slice(at, start), "true", blank);
		at = end;
	}
	parts.push(code.slice(at));
	return parts.join("");
}
