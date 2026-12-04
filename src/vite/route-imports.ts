// Drops the route modules of the other side from the routes file, so they never reach a bundle.
// The rsc build keeps `server` imports and drops `client` imports; the ssr and client builds do the
// opposite. `true` keeps the fact that the route has that module.
//
// Why a syntax tree and not a regex: an import path can hold `)`, as in `routes/_void(0)/x.tsx`,
// and a regex that stops at the first `)` cuts the call in half.
import { parseSync } from "vite";

import { EbiError } from "../core/errors.js";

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
	// Why: `[client]` names a variable, not the key `client`.
	if (key.type === "Identifier" && node.computed !== true && typeof key.name === "string") {
		return key.name;
	}
	return key.type === "Literal" && typeof key.value === "string" ? key.value : undefined;
}

function isTrue(node: unknown): boolean {
	return isNode(node) && node.type === "Literal" && node.value === true;
}

/**
 * Collects each `drop` import to replace, and each `server` or `client` value that is neither
 * `() => import(...)` nor `true`. Why the second list: the plugin can drop only the plain form, so
 * any other form, such as a block body or a variable, would put the other side's module in the bundle.
 */
function collect(
	node: unknown,
	drop: string,
	found: { ranges: Range[]; unsupported: Range[] },
): void {
	if (Array.isArray(node)) {
		for (const child of node) {
			collect(child, drop, found);
		}
		return;
	}
	if (!isNode(node)) {
		return;
	}
	if (node.type === "Property") {
		const name = keyName(node);
		if (name === "server" || name === "client") {
			const { value } = node;
			if (isLazyImport(value)) {
				if (name === drop) {
					found.ranges.push({ start: value.start, end: value.end });
				}
				return;
			}
			if (!isTrue(value) && isNode(value) && typeof value.start === "number") {
				found.unsupported.push({ start: value.start, end: Number(value.end) });
			}
		}
	}
	for (const [field, child] of Object.entries(node)) {
		if (field !== "type" && typeof child === "object") {
			collect(child, drop, found);
		}
	}
}

/**
 * The routes file with each `drop: () => import(...)` replaced by `drop: true`. Throws
 * `EBI_ROUTE_IMPORT_FORM` for a `server` or `client` value of another form.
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
	const unsupported: Range[] = [];
	const parsed = parseSync(filename, code, { lang: filename.endsWith("x") ? "tsx" : "ts" });
	const [error] = parsed.errors;
	if (error != null) {
		throw new SyntaxError(`${filename}: ${error.message}`);
	}
	collect(parsed.program, drop, { ranges, unsupported });
	const [bad] = unsupported;
	if (bad != null) {
		const line = code.slice(0, bad.start).split("\n").length;
		throw new EbiError({
			code: "EBI_ROUTE_IMPORT_FORM",
			detail: `${filename}:${line}: \`${code.slice(bad.start, bad.end)}\``,
		});
	}
	let out = code;
	for (const { start, end } of ranges.toSorted((first, second) => second.start - first.start)) {
		out = `${out.slice(0, start)}true${out.slice(end)}`;
	}
	return out;
}
