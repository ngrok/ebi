// Drops the route modules of the other side from the routes file, so they never reach a bundle.
// The rsc build keeps `server` imports and drops `client` imports; the ssr and client builds do the
// opposite. `true` keeps the fact that the route has that module.
//
// Why a syntax tree and not a regex: an import path can hold `)`, as in `routes/_void(0)/x.tsx`,
// and a regex that stops at the first `)` cuts the call in half.
import { parseSync } from "vite";

type Range = { start: number; end: number };

function isNode(value: unknown): value is Record<string, unknown> & { type: string } {
	return (
		typeof value === "object" && value != null && typeof Reflect.get(value, "type") === "string"
	);
}

/** Whether a node is `() => import(...)`: no params, and an import call as the body. */
function isLazyImport(node: unknown): node is Range {
	return (
		isNode(node) &&
		node.type === "ArrowFunctionExpression" &&
		Array.isArray(node.params) &&
		node.params.length === 0 &&
		isNode(node.body) &&
		node.body.type === "ImportExpression"
	);
}

function keyName(node: Record<string, unknown>): string | undefined {
	const { key } = node;
	if (!isNode(key)) {
		return undefined;
	}
	if (key.type === "Identifier" && typeof key.name === "string") {
		return key.name;
	}
	return key.type === "Literal" && typeof key.value === "string" ? key.value : undefined;
}

function collect(node: unknown, drop: string, ranges: Range[]): void {
	if (Array.isArray(node)) {
		for (const child of node) {
			collect(child, drop, ranges);
		}
		return;
	}
	if (!isNode(node)) {
		return;
	}
	if (node.type === "Property" && keyName(node) === drop && isLazyImport(node.value)) {
		ranges.push({ start: node.value.start, end: node.value.end });
		return;
	}
	for (const [field, child] of Object.entries(node)) {
		if (field !== "type" && typeof child === "object") {
			collect(child, drop, ranges);
		}
	}
}

/**
 * The routes file with each `drop: () => import(...)` replaced by `drop: true`.
 *
 * @example
 * dropRouteImports('route("a", "/a", { client: () => import("./a(1).tsx") })', { drop: "client", filename: "routes.ts" });
 * // => 'route("a", "/a", { client: true })'
 */
export function dropRouteImports(
	code: string,
	{ drop, filename }: { drop: "server" | "client"; filename: string },
): string {
	const ranges: Range[] = [];
	const parsed = parseSync(filename, code, { lang: filename.endsWith("x") ? "tsx" : "ts" });
	const [error] = parsed.errors;
	if (error != null) {
		throw new SyntaxError(`${filename}: ${error.message}`);
	}
	collect(parsed.program, drop, ranges);
	let out = code;
	for (const { start, end } of ranges.toSorted((first, second) => second.start - first.start)) {
		out = `${out.slice(0, start)}true${out.slice(end)}`;
	}
	return out;
}
