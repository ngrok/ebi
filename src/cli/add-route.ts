// `ebi add route`: adds a route to `routes.ts` and writes its module. Why an edit of the source text
// and not a rewrite of the AST: the file keeps its comments, its order, and its format.

import { parseSync, Visitor } from "vite";
import type { ESTree } from "vite";

import { EbiError } from "../core/errors.js";

export type RouteKind = "server" | "client";

/** The value of a string literal argument, or `undefined`. */
function stringArgument(call: ESTree.CallExpression, index: number): string | undefined {
	const argument = call.arguments[index];
	return argument?.type === "Literal" && typeof argument.value === "string"
		? argument.value
		: undefined;
}

function isNodeOf<Type extends ESTree.Node["type"]>(
	value: unknown,
	type: Type,
): value is Extract<ESTree.Node, { type: Type }> {
	return typeof value === "object" && value != null && "type" in value && value.type === type;
}

/** The array literal of an expression, through `as const` and `satisfies`, or `undefined`. */
function arrayOf(expression: unknown): ESTree.ArrayExpression | undefined {
	let inner = expression;
	while (typeof inner === "object" && inner != null && "expression" in inner) {
		inner = inner.expression;
	}
	return isNodeOf(inner, "ArrayExpression") ? inner : undefined;
}

/** The array that holds the new route: the children of `parent`, the first layout, or the default export. */
function targetArray(program: ESTree.Program, parent: string | undefined): ESTree.ArrayExpression {
	const layouts: ESTree.ArrayExpression[] = [];
	// Why the names: a typed routes file declares `const routes = [...] as const` and exports the name.
	const arrays = new Map<string, ESTree.ArrayExpression | undefined>();
	let exported: unknown;
	new Visitor({
		CallExpression(call) {
			const children = call.arguments[2];
			if (
				call.callee.type === "Identifier" &&
				call.callee.name === "layout" &&
				children?.type === "ArrayExpression" &&
				(parent == null || stringArgument(call, 0) === parent)
			) {
				layouts.push(children);
			}
		},
		VariableDeclarator(declarator) {
			if (declarator.id.type === "Identifier") {
				arrays.set(declarator.id.name, arrayOf(declarator.init));
			}
		},
		ExportDefaultDeclaration(declaration) {
			exported = declaration.declaration;
		},
	}).visit(program);
	const exportedArray = isNodeOf(exported, "Identifier")
		? arrays.get(exported.name)
		: arrayOf(exported);
	const target = layouts[0] ?? (parent == null ? exportedArray : undefined);
	if (target == null) {
		throw new EbiError({
			code: "EBI_CLI_NO_LAYOUT",
			detail: parent == null ? "no `export default [...]`" : `layout \`${parent}\``,
		});
	}
	return target;
}

/** The tabs or spaces at the start of the line that holds `offset`. */
function indentAt(source: string, offset: number): string {
	const lineStart = source.lastIndexOf("\n", offset - 1) + 1;
	return /^[\t ]*/u.exec(source.slice(lineStart))?.[0] ?? "";
}

/**
 * The routes file with one more route, at the end of `parent`'s children. With no `parent`, the
 * route goes into the first layout, or into the default export when the file has no layout.
 *
 * @example
 * addRouteToSource({ source, id: "pricing", path: "/pricing", kind: "server", modulePath: "./app/pricing.tsx" });
 */
export function addRouteToSource({
	source,
	id,
	path,
	kind,
	modulePath,
	parent,
}: {
	source: string;
	id: string;
	path: string;
	kind: RouteKind;
	modulePath: string;
	parent?: string | undefined;
}): string {
	const { program, errors } = parseSync("routes.ts", source);
	if (errors.length > 0) {
		throw new EbiError({
			code: "EBI_CLI_ROUTES_PARSE",
			detail: errors[0]?.message ?? "syntax error",
		});
	}
	const array = targetArray(program, parent);
	const last = array.elements.findLast((element) => element != null);
	const call = `route(${JSON.stringify(id)}, ${JSON.stringify(path)}, { ${kind}: () => import(${JSON.stringify(modulePath)}) }),`;
	if (last == null) {
		const indent = indentAt(source, array.start);
		return `${source.slice(0, array.start)}[\n${indent}\t${call}\n${indent}]${source.slice(array.end)}`;
	}
	const indent = indentAt(source, last.start);
	const between = source.slice(last.end, array.end - 1);
	const comma = between.trimStart().startsWith(",") ? "" : ",";
	const insertAt = comma === "" ? last.end + between.indexOf(",") + 1 : last.end;
	return `${source.slice(0, insertAt)}${comma}\n${indent}${call}${source.slice(insertAt)}`;
}

function componentName(id: string): string {
	const name = id
		.split(/[^a-zA-Z0-9]+/u)
		.filter(Boolean)
		.map((word) => word[0]?.toUpperCase() + word.slice(1))
		.join("");
	return /^[A-Z]/u.test(name) ? name : `Route${name}`;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u;

/** A param as an object key. Why the quotes: a param such as `item-id` is not an identifier. */
function key(param: string): string {
	return IDENTIFIER.test(param) ? param : JSON.stringify(param);
}

/** A param as a property access, such as `.id` or `["item-id"]`. */
function read(param: string): string {
	return IDENTIFIER.test(param) ? `.${param}` : `[${JSON.stringify(param)}]`;
}

/**
 * The source of a new route module. A server route gets a `loader`; a client route reads `params`.
 *
 * @example
 * routeModuleSource({ id: "endpoint", path: "/endpoints/:endpointId", kind: "client" });
 */
export function routeModuleSource({
	id,
	path,
	kind,
}: {
	id: string;
	path: string;
	kind: RouteKind;
}): string {
	const name = componentName(id);
	const params = path
		.split("/")
		.filter((part) => part.startsWith(":"))
		.map((part) => part.slice(1));
	const paramsType = `{ ${params.map((param) => `${key(param)}: string`).join("; ")}${params.length > 0 ? " " : ""}}`;
	const first = params[0];
	if (kind === "client") {
		return `import type { ReactNode } from "react";

export default function ${name}({ params }: { params: ${paramsType} }): ReactNode {
	return <h1>${name}${first == null ? "" : ` {params${read(first)}}`}</h1>;
}
`;
	}
	return `import type { ReactNode } from "react";

export async function loader({ params }: { params: ${paramsType} }) {
	return { params };
}

export default function ${name}({ loaderData }: { loaderData: Awaited<ReturnType<typeof loader>> }): ReactNode {
	return <h1>${name}${first == null ? "" : ` {loaderData.params${read(first)}}`}</h1>;
}
`;
}
