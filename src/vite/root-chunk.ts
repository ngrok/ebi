// One client chunk for the code that the root layout's client components need. Each page loads the
// root layout, so a module in that chunk adds no bytes to any page. Without the group, the bundler
// splits each module that two client references share into its own chunk: on ngrok.com's www,
// 60 extra requests on each page.
import { parseSync } from "vite";

function isNode(value: unknown): value is Record<string, unknown> & { type: string } {
	return (
		typeof value === "object" && value != null && typeof Reflect.get(value, "type") === "string"
	);
}

/** The expression under `as`, `satisfies`, and parentheses. */
function unwrap(node: unknown): unknown {
	return isNode(node) &&
		(node.type === "TSAsExpression" ||
			node.type === "TSSatisfiesExpression" ||
			node.type === "ParenthesizedExpression")
		? unwrap(node.expression)
		: node;
}

/** The specifier of `server: () => import("…")` in an object expression. */
function serverImport(options: unknown): string | undefined {
	if (
		!isNode(options) ||
		options.type !== "ObjectExpression" ||
		!Array.isArray(options.properties)
	) {
		return undefined;
	}
	for (const property of options.properties) {
		const key = isNode(property) ? property.key : undefined;
		const value = isNode(property) ? property.value : undefined;
		const body = isNode(value) && value.type === "ArrowFunctionExpression" ? value.body : undefined;
		const source = isNode(body) && body.type === "ImportExpression" ? body.source : undefined;
		if (
			isNode(key) &&
			key.type === "Identifier" &&
			key.name === "server" &&
			isNode(source) &&
			source.type === "Literal" &&
			typeof source.value === "string"
		) {
			return source.value;
		}
	}
	return undefined;
}

/**
 * The import specifier of the root layout's server module: the `server` import of the routes file's
 * default export when that export is an array of one `layout()`. Else `undefined`, and the build
 * makes no root chunk.
 *
 * @example
 * rootLayoutImport('export default [layout("root", { server: () => import("./root.tsx") }, [])]', "routes.ts");
 * // => "./root.tsx"
 */
export function rootLayoutImport(code: string, filename: string): string | undefined {
	const { program } = parseSync(filename, code, { lang: filename.endsWith("x") ? "tsx" : "ts" });
	const exported = program.body.find((node) => node.type === "ExportDefaultDeclaration");
	const array = unwrap(exported?.declaration);
	if (!isNode(array) || array.type !== "ArrayExpression" || !Array.isArray(array.elements)) {
		return undefined;
	}
	const elements: readonly unknown[] = array.elements;
	const call = unwrap(elements[0]);
	if (
		elements.length !== 1 ||
		!isNode(call) ||
		call.type !== "CallExpression" ||
		!isNode(call.callee) ||
		call.callee.type !== "Identifier" ||
		call.callee.name !== "layout" ||
		!Array.isArray(call.arguments)
	) {
		return undefined;
	}
	return serverImport(call.arguments[1]);
}

/** The modules that `roots` import statically, the roots too, read from the bundler's graph. */
export function reachable(
	roots: Iterable<string>,
	importsOf: (id: string) => readonly string[] | undefined,
): Set<string> {
	const seen = new Set<string>();
	const queue = [...roots];
	for (let id = queue.pop(); id != null; id = queue.pop()) {
		if (!seen.has(id)) {
			seen.add(id);
			queue.push(...(importsOf(id) ?? []));
		}
	}
	return seen;
}
