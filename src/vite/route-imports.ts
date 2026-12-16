// Drops the route modules of the other side from the routes file, so they never reach a bundle.
// The rsc build keeps `server` imports and drops `client` imports; the ssr and client builds do the
// opposite. `true` keeps the fact that the route has that module. In the rsc build, a client module
// whose exports the plugin can read gets `{ exports }` instead, from a function at the end of the file.
//
// Why a syntax tree and not a regex: an import path can hold `)`, as in `routes/_void(0)/x.tsx`,
// and a regex that stops at the first `)` cuts the call in half.
// Why each `server: () => import(...)` in the file, and not only those in route options: options
// can come from a defaults object, a spread, or a call this file names in another way, and its
// import must not reach the other side's bundle either. A `server` or `client` with another value,
// such as a label, stays as it is.
// Why the form check only in the options of `route`, `layout`, and `resource` from ebi: those are
// the objects that are certainly routes. A form this file cannot see, or a call it does not
// recognize, passes here, and `assertDropped` checks the loaded table in the server environments.
// The limit: only this file is rewritten, by the path in `ebi({ routes })`. An import in options from another module stays in each
// bundle, and `assertDropped` sees it only if its route is in the table when the server loads it,
// not when a flag leaves the route out. So `EBI_ROUTE_IMPORT_FORM` asks for inline options.
import path from "node:path";

import { parseSync } from "vite";

import { EbiError } from "../core/errors.js";

export type Node = Record<string, unknown> & { type: string; start: number; end: number };

/**
 * The parser language of each module type or extension. Why `jsx` for JavaScript: it also reads
 * plain JavaScript, and a later plugin can compile the JSX.
 */
export const LANGS: Record<string, "jsx" | "ts" | "tsx"> = {
	js: "jsx",
	mjs: "jsx",
	jsx: "jsx",
	ts: "ts",
	mts: "ts",
	tsx: "tsx",
};

/** The index of the options argument of each route function. */
const OPTIONS_ARGUMENT: Record<string, number> = { route: 2, layout: 1, resource: 2 };

export function isNode(value: unknown): value is Node {
	return (
		typeof value === "object" && value != null && typeof Reflect.get(value, "type") === "string"
	);
}

/** The expression inside parentheses and TypeScript-only wrappers, such as `as` and `satisfies`. */
export function unwrap(node: unknown): unknown {
	let current = node;
	while (
		isNode(current) &&
		(current.type === "ParenthesizedExpression" ||
			current.type === "TSAsExpression" ||
			current.type === "TSSatisfiesExpression" ||
			current.type === "TSNonNullExpression" ||
			current.type === "TSTypeAssertion")
	) {
		current = current.expression;
	}
	return current;
}

/** A string that the source spells out: a string literal, or a template with no `${}`. */
export function staticString(node: unknown): string | undefined {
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
	return lazyImportSource(node) != null;
}

/** The module that `() => import("./file")` names, or `undefined` for another form. */
function lazyImportSource(node: unknown): string | undefined {
	const arrow = unwrap(node);
	if (!isNode(arrow) || arrow.type !== "ArrowFunctionExpression") {
		return undefined;
	}
	const body = unwrap(arrow.body);
	return Array.isArray(arrow.params) &&
		arrow.params.length === 0 &&
		isNode(body) &&
		body.type === "ImportExpression"
		? staticString(unwrap(body.source))
		: undefined;
}

/** The path of a lazy import, such as `./page.tsx` in `() => import("./page.tsx")`. */
function importSource(node: unknown): string | undefined {
	const arrow = unwrap(node);
	const body = isNode(arrow) ? unwrap(arrow.body) : undefined;
	return isNode(body) ? (staticString(unwrap(body.source)) ?? undefined) : undefined;
}

/** The key of a property, or `null` for a computed key that the source does not spell out. */
export function keyName(property: Node): string | null {
	const key = unwrap(property.key);
	if (property.computed !== true && isNode(key) && key.type === "Identifier") {
		return typeof key.name === "string" ? key.name : null;
	}
	if (
		isNode(key) &&
		key.type === "Literal" &&
		(typeof key.value === "number" || typeof key.value === "bigint")
	) {
		return String(key.value);
	}
	return staticString(key) ?? null;
}

export type Functions = {
	/** The index of the options argument of each local name of `route`, `layout`, and `resource`. */
	names: Map<string, number>;
	/** The local names of namespace imports, such as `ebi` in `import * as ebi`. */
	namespaces: Set<string>;
};

/**
 * The local names that an import declaration gives `route`, `layout`, or `resource` (with the index
 * of the options argument), or a namespace (with `undefined`).
 */
function importedFunctions(statement: Node): [local: string, index: number | undefined][] {
	const specifiers: unknown[] = Array.isArray(statement.specifiers) ? statement.specifiers : [];
	return specifiers.flatMap((specifier): [string, number | undefined][] => {
		const local = isNode(specifier) && isNode(specifier.local) ? specifier.local.name : undefined;
		if (!isNode(specifier) || typeof local !== "string") {
			return [];
		}
		if (specifier.type === "ImportNamespaceSpecifier") {
			return [[local, undefined]];
		}
		const imported = isNode(specifier.imported)
			? (Reflect.get(specifier.imported, "name") ?? staticString(specifier.imported))
			: undefined;
		const index = typeof imported === "string" ? OPTIONS_ARGUMENT[imported] : undefined;
		return specifier.type === "ImportSpecifier" && index != null ? [[local, index]] : [];
	});
}

/**
 * The local names of `route`, `layout`, and `resource` and of namespace imports, from the imports
 * whose source `isEbi` accepts. Why the source: another module can export a function with the same
 * name, and its options are not route options.
 */
export function routeFunctions(program: Node, isEbi: (source: string) => boolean): Functions {
	const functions: Functions = { names: new Map(), namespaces: new Set() };
	const statements: unknown[] = Array.isArray(program.body) ? program.body : [];
	const imports = statements.filter(
		(statement): statement is Node => isNode(statement) && statement.type === "ImportDeclaration",
	);
	for (const statement of imports) {
		const from = staticString(statement.source);
		const found = importedFunctions(statement);
		if (from != null && found.length > 0 && isEbi(from)) {
			for (const [local, index] of found) {
				if (index == null) {
					functions.namespaces.add(local);
				} else {
					functions.names.set(local, index);
				}
			}
		}
	}
	return functions;
}

/** The options index of a call to a route function: `route(...)` or `ebi.route(...)`. */
export function optionsIndex(node: unknown, functions: Functions): number | undefined {
	const callee = unwrap(node);
	if (isNode(callee) && callee.type === "Identifier") {
		return functions.names.get(String(callee.name));
	}
	const receiver = isNode(callee) ? unwrap(callee.object) : undefined;
	if (
		!isNode(callee) ||
		callee.type !== "MemberExpression" ||
		!isNode(receiver) ||
		receiver.type !== "Identifier" ||
		!functions.namespaces.has(String(receiver.name))
	) {
		return undefined;
	}
	// Why `keyName`: `ebi["route"]` names the same export as `ebi.route`.
	const name = isNode(callee.property) ? keyName({ ...callee, key: callee.property }) : undefined;
	return name == null ? undefined : OPTIONS_ARGUMENT[name];
}

type Walk = { code: string; filename: string; drop: string; functions: Functions };

function fail(walk: Walk, node: Node, why: string): never {
	throw new EbiError({
		code: "EBI_ROUTE_IMPORT_FORM",
		detail: `${walk.filename}: ${why}: \`${walk.code.slice(node.start, node.end)}\``,
	});
}

/** Checks the form of `server` and `client` in one route options object. */
function checkOptions(options: Node, walk: Walk): void {
	const all: unknown[] = Array.isArray(options.properties) ? options.properties : [];
	// Why a spread passes: a value in it can be replaced by a later key, and `assertDropped` checks
	// what reaches the table at load. An import in an arm that is not taken stays, as on main.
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
		}
	}
}

/** The object literals that options can be, also in each arm of `? :`, `||`, `&&`, and `??`. */
export function optionObjects(node: unknown): Node[] {
	const current = unwrap(node);
	if (!isNode(current)) {
		return [];
	}
	if (current.type === "ObjectExpression") {
		return [current];
	}
	if (current.type === "ConditionalExpression") {
		return [...optionObjects(current.consequent), ...optionObjects(current.alternate)];
	}
	if (current.type !== "LogicalExpression") {
		return [];
	}
	// Why not the left of `&&`: it is truthy when the right is the result, so it is a guard.
	const right = optionObjects(current.right);
	return current.operator === "&&" ? right : [...optionObjects(current.left), ...right];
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
	if (node.type === "CallExpression") {
		const index = optionsIndex(node.callee, walk.functions);
		const all: unknown[] = Array.isArray(node.arguments) ? node.arguments : [];
		const argument = index == null ? undefined : all[index];
		for (const options of optionObjects(argument)) {
			checkOptions(options, walk);
		}
	}
	const { value } = node;
	if (
		node.type === "Property" &&
		isNode(value) &&
		keyName(node) === walk.drop &&
		isLazyImport(value)
	) {
		ranges.push(value);
	}
	for (const [field, child] of Object.entries(node)) {
		if (field !== "type" && typeof child === "object") {
			visit(child, walk, ranges);
		}
	}
}

/** The name of each binding that a top-level statement declares, or `undefined` for another form. */
function declaredNames(statement: Node): string[] | undefined {
	const declaration =
		statement.type === "ExportNamedDeclaration" && isNode(statement.declaration)
			? statement.declaration
			: statement;
	if (declaration.type === "ImportDeclaration") {
		const specifiers: unknown[] = Array.isArray(declaration.specifiers)
			? declaration.specifiers
			: [];
		const names = specifiers.map((specifier) =>
			isNode(specifier) && isNode(specifier.local) ? specifier.local.name : undefined,
		);
		return names.length > 0 && names.every((name) => typeof name === "string")
			? names.filter((name) => typeof name === "string")
			: undefined;
	}
	if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
		const id = declaration.id;
		return isNode(id) && typeof id.name === "string" ? [id.name] : undefined;
	}
	if (declaration.type === "VariableDeclaration" && Array.isArray(declaration.declarations)) {
		const names = declaration.declarations.map((declarator: unknown) =>
			isNode(declarator) ? bindingNames(declarator.id) : undefined,
		);
		return names.every((list) => list != null) ? names.flat() : undefined;
	}
	return undefined;
}

/**
 * The names that a binding pattern declares, such as `a` and `b` in `{ a, b: [b] }`, or
 * `undefined` for a pattern with a default value, which runs code.
 */
function bindingNames(pattern: unknown): string[] | undefined {
	if (!isNode(pattern)) {
		return undefined;
	}
	if (pattern.type === "Identifier") {
		return typeof pattern.name === "string" ? [pattern.name] : undefined;
	}
	let parts: unknown[] = [];
	if (pattern.type === "ObjectPattern" && Array.isArray(pattern.properties)) {
		parts = pattern.properties.map((property: unknown) =>
			isNode(property) && property.type === "Property" ? property.value : property,
		);
	} else if (pattern.type === "ArrayPattern" && Array.isArray(pattern.elements)) {
		parts = pattern.elements.filter((element: unknown) => element != null);
	} else if (pattern.type === "RestElement") {
		parts = [pattern.argument];
	} else {
		return undefined;
	}
	const names = parts.map((part) => bindingNames(part));
	return names.every((list) => list != null) ? names.flat() : undefined;
}

/** The expressions that run no code when a variable gets them. */
const QUIET_VALUES = new Set([
	"ArrowFunctionExpression",
	"FunctionExpression",
	"Identifier",
	"Literal",
]);

/**
 * Whether the build can drop a statement with no change to what the rest of the file does. Why: a
 * value that only the hook reads can still change the route table when it runs, such as
 * `const count = routes.push(page)`.
 */
function isQuiet(statement: Node): boolean {
	if (statement.type === "ImportDeclaration" || statement.type === "FunctionDeclaration") {
		return true;
	}
	if (statement.type !== "VariableDeclaration" || !Array.isArray(statement.declarations)) {
		return false;
	}
	return statement.declarations.every(
		(declarator: unknown) =>
			isNode(declarator) && isNode(declarator.init) && QUIET_VALUES.has(declarator.init.type),
	);
}

/** The field of each node type that names a property or a label, not a binding. */
const KEY_FIELDS: Record<string, string> = {
	MemberExpression: "property",
	JSXMemberExpression: "property",
	Property: "key",
	MethodDefinition: "key",
	PropertyDefinition: "key",
	TSPropertySignature: "key",
	LabeledStatement: "label",
	BreakStatement: "label",
	ContinueStatement: "label",
	JSXAttribute: "name",
	ImportSpecifier: "imported",
	ExportSpecifier: "exported",
};

/** Whether the node in `field` of `parent` names a property or a label, not a binding. */
function isKey(parent: Node | undefined, field: string): boolean {
	return parent != null && KEY_FIELDS[parent.type] === field && parent.computed !== true;
}

/**
 * Each identifier in a tree that can read a binding, with its position. A property key, such as
 * `name` in `error.name`, is not one. Why no scope analysis: a name that a local shadows counts as
 * a read, so the transform keeps more, never less.
 */
function references(node: unknown, found: Node[], at?: { parent: Node; field: string }): Node[] {
	if (Array.isArray(node)) {
		for (const child of node) {
			references(child, found, at);
		}
	} else if (isNode(node)) {
		if (
			(node.type === "Identifier" || node.type === "JSXIdentifier") &&
			!isKey(at?.parent, at?.field ?? "")
		) {
			found.push(node);
		}
		for (const [field, child] of Object.entries(node)) {
			if (field !== "type" && typeof child === "object") {
				references(child, found, { parent: node, field });
			}
		}
	}
	return found;
}

/** The function node types. */
const FUNCTION_TYPES = new Set([
	"FunctionDeclaration",
	"FunctionExpression",
	"ArrowFunctionExpression",
]);

/** The nodes that end the reach of a `var`: functions, and class static blocks and bodies. */
const VAR_SCOPES = new Set([
	"FunctionDeclaration",
	"FunctionExpression",
	"ArrowFunctionExpression",
	"StaticBlock",
	"ClassBody",
]);

/** The names that `var` declares in a function body or static block, also in its inner blocks. */
function varNames(node: unknown, found: string[]): string[] {
	if (Array.isArray(node)) {
		for (const child of node) {
			varNames(child, found);
		}
	} else if (isNode(node) && !VAR_SCOPES.has(node.type)) {
		if (node.type === "VariableDeclaration" && node.kind === "var") {
			found.push(...(declaredNames(node) ?? []));
		}
		for (const [field, child] of Object.entries(node)) {
			if (field !== "type" && typeof child === "object") {
				varNames(child, found);
			}
		}
	}
	return found;
}

/** The names that the statements of a block declare for that block only. */
function blockNames(statements: unknown): string[] {
	return (Array.isArray(statements) ? statements : []).flatMap((statement: unknown) =>
		isNode(statement) &&
		(statement.type === "ClassDeclaration" ||
			statement.type === "FunctionDeclaration" ||
			(statement.type === "VariableDeclaration" && statement.kind !== "var"))
			? (declaredNames(statement) ?? [])
			: [],
	);
}

/** The names of a function's own name and parameters, which its whole node can read. */
function functionNames(node: Node): string[] {
	const params: unknown[] = Array.isArray(node.params) ? node.params : [];
	return [
		// Why not a declaration's name: it binds in the scope around the declaration.
		...(node.type !== "FunctionDeclaration" && isNode(node.id) && typeof node.id.name === "string"
			? [node.id.name]
			: []),
		...params.flatMap(
			(param) =>
				bindingNames(isNode(param) && param.type === "AssignmentPattern" ? param.left : param) ??
				[],
		),
	];
}

/**
 * The parts of a function in which `name` is its own: all of it for its name or a parameter, its
 * body for a `var`. Why not all of it for a `var`: a parameter's default reads the outer binding.
 */
function functionParts(node: Node, name: string): unknown[] {
	if (functionNames(node).includes(name)) {
		return [node];
	}
	return varNames(node.body, []).includes(name) ? [node.body] : [];
}

/**
 * The parts of `node` in which a binding of its own named `name` hides the hook. Why parts: a
 * body's `var` does not reach a parameter's default, and a switch's `let` does not reach its
 * discriminant.
 */
function localParts(node: Node, name: string): unknown[] {
	if (FUNCTION_TYPES.has(node.type)) {
		return functionParts(node, name);
	}
	const [names, parts] = ownBindings(node);
	return names.includes(name) ? parts : [];
}

/** The names that a scope node other than a function declares, with the parts that they reach. */
function ownBindings(node: Node): [string[], unknown[]] {
	switch (node.type) {
		case "ClassExpression": {
			return [isNode(node.id) && typeof node.id.name === "string" ? [node.id.name] : [], [node]];
		}
		case "BlockStatement": {
			return [blockNames(node.body), [node]];
		}
		case "StaticBlock": {
			return [[...blockNames(node.body), ...varNames(node.body, [])], [node]];
		}
		case "SwitchStatement": {
			const cases: unknown[] = Array.isArray(node.cases) ? node.cases : [];
			return [cases.flatMap((item) => (isNode(item) ? blockNames(item.consequent) : [])), cases];
		}
		case "CatchClause": {
			return [bindingNames(node.param) ?? [], [node]];
		}
		case "ForStatement":
		case "ForInStatement":
		case "ForOfStatement": {
			return [blockNames([node.init ?? node.left]), [node]];
		}
		default: {
			return [[], []];
		}
	}
}

/**
 * The parts of the file in which `name` is a local binding: a function's own name, parameter, or
 * `var`, a block's `let`, `const`, `class`, or `function`, or a `catch` parameter. Why: a parameter
 * named `handleError` in another function is not the hook.
 */
function shadowingScopes(node: unknown, name: string, found: Node[]): Node[] {
	if (Array.isArray(node)) {
		for (const child of node) {
			shadowingScopes(child, name, found);
		}
	} else if (isNode(node)) {
		found.push(...localParts(node, name).filter((part) => isNode(part)));
		for (const [field, child] of Object.entries(node)) {
			if (field !== "type" && typeof child === "object") {
				shadowingScopes(child, name, found);
			}
		}
	}
	return found;
}

/** Each decorator in a tree, such as `@dec(x)` on a class or a parameter. */
function decoratorNodes(node: unknown, found: Node[]): Node[] {
	if (Array.isArray(node)) {
		for (const child of node) {
			decoratorNodes(child, found);
		}
	} else if (isNode(node)) {
		if (node.type === "Decorator") {
			found.push(node);
		}
		for (const [field, child] of Object.entries(node)) {
			if (field !== "type" && typeof child === "object") {
				decoratorNodes(child, found);
			}
		}
	}
	return found;
}

/**
 * The server-only statements of the routes file: the `handleError` export, and each import or
 * private declaration that only the dropped statements read. Why: an error tracker's server SDK
 * must not reach the browser. A statement that another one also reads, or that nothing reads,
 * stays. Throws `EBI_HANDLE_ERROR_FORM` for a form of `handleError` that the build cannot drop.
 */
function serverOnlyStatements(program: Node, filename: string): Node[] {
	const statements = (Array.isArray(program.body) ? program.body : []).filter((node) =>
		isNode(node),
	);
	const refuse = (): never => {
		throw new EbiError({ code: "EBI_HANDLE_ERROR_FORM", detail: filename });
	};
	/** The name that an export specifier gives, also a quoted one: `export { x as "y" }`. */
	const exportedAs = (node: unknown): unknown => {
		if (!isNode(node)) {
			return undefined;
		}
		return node.type === "Literal" ? node.value : node.name;
	};
	// Why `export *` too: the build cannot see whether the other module exports `handleError`.
	const exportsHook = (statement: Node): boolean => {
		if (statement.type === "ExportAllDeclaration") {
			return statement.exported == null || exportedAs(statement.exported) === "handleError";
		}
		const specifiers: unknown[] = Array.isArray(statement.specifiers) ? statement.specifiers : [];
		return specifiers.some(
			(specifier) => isNode(specifier) && exportedAs(specifier.exported) === "handleError",
		);
	};
	const hook = statements.find(
		(statement) =>
			statement.type === "ExportNamedDeclaration" &&
			declaredNames(statement)?.includes("handleError") === true,
	);
	if (statements.some((statement) => exportsHook(statement))) {
		refuse();
	}
	if (hook == null) {
		return [];
	}
	const inside = (node: Node, outer: Node): boolean =>
		node.start >= outer.start && node.end <= outer.end;
	const declaration = isNode(hook.declaration) ? hook.declaration : hook;
	const declarators: unknown[] = Array.isArray(declaration.declarations)
		? declaration.declarations
		: [];
	const declarator = declarators[0];
	// One plain name with its value in the declaration. Why: a later assignment would stay in the
	// bundle, and a pattern such as `{ capture: handleError }` can declare other names.
	if (
		declarators.length > 1 ||
		(declaration.type === "VariableDeclaration" &&
			(!isNode(declarator) ||
				declarator.init == null ||
				!isNode(declarator.id) ||
				declarator.id.type !== "Identifier"))
	) {
		refuse();
	}
	const reads = references(program, []);
	/** The reads of a name. Those inside the statement that declares it include its own name. */
	const readsOf = (name: string): Node[] => reads.filter((node) => node.name === name);
	const scopes = shadowingScopes(program, "handleError", []);
	const decorators = decoratorNodes(program, []);
	// Why each read in a decorator: a legacy decorator's argument runs outside its class, where a
	// parameter of the same name does not reach, and a class's own decorators run before its name.
	const isRead = (node: Node): boolean =>
		decorators.some((decorator) => inside(node, decorator)) ||
		!scopes.some((scope) => inside(node, scope));
	if (readsOf("handleError").some((node) => !inside(node, hook) && isRead(node))) {
		refuse();
	}
	const dropped = [hook];
	const candidates = statements.filter((statement) => isQuiet(statement));
	let grew = true;
	while (grew) {
		grew = false;
		for (const candidate of candidates.filter((statement) => !dropped.includes(statement))) {
			const names = declaredNames(candidate) ?? [];
			const outside = names
				.flatMap((name) => readsOf(name))
				.filter((node) => !inside(node, candidate));
			if (
				outside.length > 0 &&
				outside.every((node) => dropped.some((statement) => inside(node, statement)))
			) {
				dropped.push(candidate);
				grew = true;
			}
		}
	}
	return dropped;
}

export const LINE_TERMINATORS = new Set(["\n", "\r", "\u2028", "\u2029"]);

/** Spaces in place of the code, with each line break kept, so all other positions stay the same. */
function blank(original: string): string {
	return Array.from({ length: original.length }, (_, index) =>
		LINE_TERMINATORS.has(original[index] ?? "") ? original[index] : " ",
	).join("");
}

/**
 * The code that replaces an import: `true`, padded with spaces to the import's length. It keeps each
 * line break and each UTF-16 code unit's column, so the positions of all other code stay the same
 * and the file needs no new source map. `true` goes in the first run of four units with no line
 * break; `() => import("")` always has one.
 */
function marker(original: string): string {
	// Why indexes and not a `u` regex: a regex with `u` reads a surrogate pair as one character.
	const spaces = blank(original);
	const at = spaces.search(/ {4}/u);
	return `${spaces.slice(0, at)}true${spaces.slice(at + 4)}`;
}

/**
 * The name of the function that the rsc build appends to give each client route its exports: one
 * that the file does not use yet, so it cannot clash with the app's own names.
 */
function factsName(code: string): string {
	let name = "__ebiClient";
	while (code.includes(name)) {
		name += "_";
	}
	return name;
}

/**
 * The code that replaces a client import in the rsc build: `call`, padded as `marker` pads `true`,
 * or `undefined` when the call does not fit on one line of the import.
 */
function factsMarker(original: string, call: string): string | undefined {
	const spaces = blank(original);
	const at = spaces.search(new RegExp(` {${call.length}}`, "u"));
	return at === -1 ? undefined : `${spaces.slice(0, at)}${call}${spaces.slice(at + call.length)}`;
}

/**
 * The names that a module exports, or `undefined` when its code does not list them all, as with
 * `export *`. `default` names the default export.
 *
 * @example
 * moduleExports('export default function Page() {}\nexport { Boundary as ErrorBoundary };', "page.tsx"); // => ["default", "ErrorBoundary"]
 */
export function moduleExports(code: string, filename: string): string[] | undefined {
	const parsed = parseSync(filename, code, {
		lang: LANGS[path.extname(filename).slice(1)] ?? "jsx",
	});
	if (parsed.errors.length > 0 || !Array.isArray(parsed.program.body)) {
		return undefined;
	}
	const lists = parsed.program.body.map((statement: unknown) => statementExports(statement));
	return lists.every((list) => list != null) ? lists.flat() : undefined;
}

/** The name an export gives, also a quoted one: `export { x as "y" }`. */
function exportedName(node: Node): string {
	return String(node.type === "Literal" ? node.value : node.name);
}

/** The names that one statement exports, or `undefined` when the code does not list them. */
function statementExports(statement: unknown): string[] | undefined {
	if (!isNode(statement)) {
		return [];
	}
	if (statement.type === "ExportDefaultDeclaration") {
		return ["default"];
	}
	if (statement.type === "ExportAllDeclaration") {
		return isNode(statement.exported) ? [exportedName(statement.exported)] : undefined;
	}
	if (statement.type !== "ExportNamedDeclaration") {
		return [];
	}
	// Why: a type is gone at run time, so the browser's module does not have it.
	if (statement.exportKind === "type") {
		return [];
	}
	const declared = isNode(statement.declaration) ? declarationExports(statement.declaration) : [];
	const specifiers: unknown[] = Array.isArray(statement.specifiers) ? statement.specifiers : [];
	const named = specifiers.flatMap((specifier) =>
		isNode(specifier) && specifier.exportKind !== "type" && isNode(specifier.exported)
			? [exportedName(specifier.exported)]
			: [],
	);
	return declared == null ? undefined : [...declared, ...named];
}

/** The TypeScript declarations that leave nothing at run time. */
const TYPE_DECLARATIONS = new Set([
	"TSTypeAliasDeclaration",
	"TSInterfaceDeclaration",
	"TSDeclareFunction",
]);

/** The run-time names that an exported declaration gives, or `undefined` when unknown. */
function declarationExports(declaration: Node): string[] | undefined {
	if (TYPE_DECLARATIONS.has(declaration.type) || declaration.declare === true) {
		return [];
	}
	if (declaration.type === "TSEnumDeclaration" || declaration.type === "TSModuleDeclaration") {
		const { id } = declaration;
		return isNode(id) && typeof id.name === "string" ? [id.name] : undefined;
	}
	return declaredNames(declaration);
}

/**
 * The routes file with each `drop: () => import(...)` property replaced by `drop: true`. With
 * `drop: "server"`, the `handleError` export and each import that only it reads become spaces too. Throws
 * `EBI_ROUTE_IMPORT_FORM` for a `server` or `client` of another form in the options of a route
 * function: one that the file imports from a source that `isEbi` accepts. Each replacement keeps
 * the positions of all other code, so the file needs no new source map.
 *
 * @example
 * dropRouteImports('import { route } from "@ngrok/ebi";\nroute("a", "/a", { client: () => import("./a(1).tsx") })', { drop: "client", filename: "routes.ts", isEbi: (source) => source === "@ngrok/ebi" });
 * // => the same code with `client: true` and spaces where the import was
 */
export function dropRouteImports(
	code: string,
	{
		drop,
		filename,
		isEbi,
		moduleType,
		clientExports,
		unplaced,
	}: {
		drop: "server" | "client";
		filename: string;
		isEbi: (source: string) => boolean;
		/** The module type that the bundler gives, such as `ts` for a virtual module. */
		moduleType?: string | undefined;
		/**
		 * With `drop: "client"`, the exports of a client module by its import path, or `null`
		 * when unknown. A known list replaces `true` with `{ exports }`.
		 */
		clientExports?: ((source: string) => readonly string[] | null) | undefined;
		/** Gets each client import whose exports are known but whose call does not fit its line. */
		unplaced?: ((source: string) => void) | undefined;
	},
): string {
	const file = filename.replace(/\?.*$/su, "");
	const lang = LANGS[moduleType ?? path.extname(file).slice(1)] ?? "jsx";
	const parsed = parseSync(filename, code, { lang });
	const [error] = parsed.errors;
	if (error != null) {
		throw new SyntaxError(`${filename}: ${error.codeframe ?? error.message}`);
	}
	const { program } = parsed;
	if (!isNode(program)) {
		return code;
	}
	const functions = routeFunctions(program, isEbi);
	const ranges: Node[] = [];
	visit(program, { code, filename, drop, functions }, ranges);
	// Why with the server imports: the ssr and client builds drop each server-only part of the file.
	const statements = drop === "server" ? serverOnlyStatements(program, filename) : [];
	if (ranges.length === 0 && statements.length === 0) {
		return code;
	}
	const parts: string[] = [];
	let at = 0;
	const facts: (readonly string[])[] = [];
	const name = factsName(code);
	const replaceImport = (node: Node): ((original: string) => string) => {
		const source = importSource(node);
		const exports = drop === "client" && source != null ? clientExports?.(source) : undefined;
		if (exports == null || source == null) {
			return marker;
		}
		const placed = factsMarker(code.slice(node.start, node.end), `${name}(${facts.length})`);
		if (placed == null) {
			unplaced?.(source);
			return marker;
		}
		facts.push(exports);
		return () => placed;
	};
	const all = [
		...ranges.map((node) => ({ node, replace: replaceImport(node) })),
		// Why the `;`: a file with no semicolons must not join the statements around the dropped one.
		...statements.map((node) => ({
			node,
			replace: (original: string) => `;${blank(original.slice(1))}`,
		})),
	].toSorted((first, second) => first.node.start - second.node.start);
	for (const {
		node: { start, end },
		replace,
	} of all) {
		// Why: an import inside a dropped statement or import goes with it.
		if (start >= at) {
			parts.push(code.slice(at, start), replace(code.slice(start, end)));
			at = end;
		}
	}
	parts.push(code.slice(at));
	// Why a function declaration at the end: it is hoisted, so the route table can call it, and the
	// code above keeps its positions.
	if (facts.length > 0) {
		const list = facts.map((exports) => `{ exports: ${JSON.stringify(exports)} }`).join(", ");
		parts.push(`\nfunction ${name}(i) {\n\treturn [${list}][i];\n}\n`);
	}
	return parts.join("");
}

/** Calls `found` with each call expression under a node. */
function eachCall(node: unknown, found: (call: Node) => void): void {
	if (Array.isArray(node)) {
		for (const child of node) {
			eachCall(child, found);
		}
		return;
	}
	if (!isNode(node)) {
		return;
	}
	if (node.type === "CallExpression") {
		found(node);
	}
	for (const [field, child] of Object.entries(node)) {
		if (field !== "type" && typeof child === "object") {
			eachCall(child, found);
		}
	}
}

/**
 * The module that each client route of the routes file imports, by route id. Only a route call
 * that spells out its id and has one options object has an entry, and only when no other route
 * call of the file has the id: the build reads the file and does not run it. Why that is enough: the server uses the entries only to preload a document's
 * modules, and a route with no entry loads its module as the router asks for it.
 *
 * @example
 * clientRouteModules('import { route } from "@ngrok/ebi";\nexport default [route("a", "/a", { client: () => import("./a.tsx") })];', { filename: "routes.ts", isEbi: (source) => source === "@ngrok/ebi" });
 * // => Map { "a" => "./a.tsx" }
 */
export function clientRouteModules(
	code: string,
	{
		filename,
		isEbi,
		moduleType,
	}: {
		filename: string;
		isEbi: (source: string) => boolean;
		/** The module type that the bundler gives, such as `ts` for a virtual module. */
		moduleType?: string | undefined;
	},
): Map<string, string> {
	const file = filename.replace(/\?.*$/su, "");
	const lang = LANGS[moduleType ?? path.extname(file).slice(1)] ?? "jsx";
	const { program } = parseSync(filename, code, { lang });
	const modules = new Map<string, string>();
	if (!isNode(program)) {
		return modules;
	}
	const functions = routeFunctions(program, isEbi);
	/** Each route id that the file spells out, and whether more than one route call has it. */
	const repeated = new Map<string, boolean>();
	eachCall(program, (call) => {
		const index = optionsIndex(call.callee, functions);
		const all: unknown[] = Array.isArray(call.arguments) ? call.arguments : [];
		const id = staticString(unwrap(all[0]));
		if (index != null && id != null) {
			repeated.set(id, repeated.has(id));
		}
		const options = index == null ? [] : optionObjects(all[index]);
		const [only] = options;
		if (id == null || only == null || options.length !== 1) {
			return;
		}
		const properties: unknown[] = Array.isArray(only.properties) ? only.properties : [];
		for (const property of properties) {
			const source =
				isNode(property) && property.type === "Property" && keyName(property) === "client"
					? lazyImportSource(property.value)
					: undefined;
			if (source != null) {
				modules.set(id, source);
			}
		}
	});
	// Why: the file does not tell which of two routes with one id the route table holds, such as
	// two variants of which the file exports one. A preload of the other route's files is wrong.
	for (const [id, isRepeated] of repeated) {
		if (isRepeated) {
			modules.delete(id);
		}
	}
	return modules;
}
