// Moves each route's `prefetch` out of the client's routes file into a chunk of its own. The router
// imports the route table at startup, so code that only `prefetch` reads, such as an API client and
// its message schemas, would otherwise load and parse before the first paint. The router loads the
// chunks when the browser is idle after hydration, and a navigation or an intent that comes first
// loads its chunk then. A document load needs no `prefetch` before hydration, because the server
// sends the data with the page.
//
// Why a spread of a hoisted function and not `prefetch: () => import(...)` in place: the replacement
// keeps the length and the line breaks of the property, so the file needs no new source map. The
// shortest property, `prefetch`, has room for `...$0()`. A function declaration is hoisted, so the
// route calls can use it before the end of the file, where it is.
// Why a stub that calls the chunk and not a loader that the router awaits: the router calls
// `prefetch` and does not wait for it, so the stub starts the chunk at the same time. The stub also
// has a `load` function, which the router calls when the browser is idle.
// Why only imports go with the chunk: a copy of a module-level `const` is not the same value, such as
// an object that other code changes. Any other name that `prefetch` reads stops the build with
// `EBI_PREFETCH_CLOSURE`.
// Why only a function, a method, or an import moves: another expression, such as a call, `? :`, or
// `api.plan`, runs or reads its value once for each route that the routes file makes, and it can be
// `undefined`. A function that reads the receiver of the code around it, such as an arrow with
// `this`, also stays. Each stays in place.
import path from "node:path";

import { parseSync } from "vite";

import { EbiError } from "../core/errors.js";
import type { Functions, Node } from "./route-imports.js";
import {
	isNode,
	keyName,
	LANGS,
	LINE_TERMINATORS,
	optionObjects,
	optionsIndex,
	routeFunctions,
	staticString,
	unwrap,
} from "./route-imports.js";

type Binding = {
	kind: "import" | "other";
	/** The statement that declares the name. */
	statement: Node;
	/** The import specifier, for an import. */
	specifier?: Node;
};

type Scope = { parent: Scope | undefined; names: Map<string, Binding>; start: number; end: number };

/** A name that the code reads, with the binding and the scope that declare it. */
type Reference = {
	name: string;
	at: number;
	binding: Binding | undefined;
	scope: Scope | undefined;
};

type Target = { property: Node; value: Node; routeId: string };

type Walk = {
	code: string;
	functions: Functions;
	module: Scope;
	references: Reference[];
	targets: Target[];
};

type Visitor = (node: Node, scope: Scope, walk: Walk) => void;

/** The fields that hold types. Why: a type names no value. The build reaches the routes file after Vite's TypeScript transform, so this is only a guard. */
const TYPE_FIELDS = new Set([
	"type",
	"typeAnnotation",
	"returnType",
	"typeParameters",
	"typeArguments",
]);

/** The TypeScript nodes that hold a value in `expression`. Each other `TS` node is a type. */
const TS_EXPRESSIONS = new Set([
	"TSAsExpression",
	"TSSatisfiesExpression",
	"TSNonNullExpression",
	"TSTypeAssertion",
	"TSInstantiationExpression",
]);

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

function local(statement: Node): Binding {
	return { kind: "other", statement };
}

function nodes(value: unknown): Node[] {
	if (Array.isArray(value)) {
		return value.filter((item) => isNode(item));
	}
	return isNode(value) ? [value] : [];
}

/** The names that a binding pattern declares, such as `a` and `b` in `{ a, b: [b] = [] }`. */
function patternNames(node: unknown): string[] {
	if (!isNode(node)) {
		return [];
	}
	if (node.type === "Identifier") {
		return [String(node.name)];
	}
	if (node.type === "ObjectPattern") {
		return nodes(node.properties).flatMap((property) =>
			patternNames(property.type === "RestElement" ? property.argument : property.value),
		);
	}
	if (node.type === "ArrayPattern") {
		return nodes(node.elements).flatMap((element) => patternNames(element));
	}
	if (node.type === "AssignmentPattern") {
		return patternNames(node.left);
	}
	return node.type === "RestElement" ? patternNames(node.argument) : [];
}

/** Declares the names of a variable declaration in a scope. */
function declareVariables(statement: Node, scope: Scope, binding: Binding): void {
	for (const declarator of nodes(statement.declarations)) {
		for (const name of patternNames(declarator.id)) {
			scope.names.set(name, binding);
		}
	}
}

/** Declares the `let`, `const`, `class`, and `function` names of a list of statements in a scope. */
function declareLexical(statements: Node[], scope: Scope): void {
	for (const statement of statements) {
		if (statement.type === "VariableDeclaration" && statement.kind !== "var") {
			declareVariables(statement, scope, local(statement));
		}
		if (
			(statement.type === "ClassDeclaration" || statement.type === "FunctionDeclaration") &&
			isNode(statement.id)
		) {
			scope.names.set(String(statement.id.name), local(statement));
		}
	}
}

/** Declares each `var` name in a function body, in nested blocks too, but not in nested functions or classes. */
function declareVars(node: unknown, scope: Scope): void {
	const inside = nodes(node).filter(
		(item) => !FUNCTIONS.has(item.type) && !item.type.startsWith("Class"),
	);
	for (const item of inside) {
		if (item.type === "VariableDeclaration" && item.kind === "var") {
			declareVariables(item, scope, local(item));
		}
		for (const [field, value] of Object.entries(item)) {
			if (field !== "type" && typeof value === "object") {
				declareVars(value, scope);
			}
		}
	}
}

/** The module scope: each import, and each top-level declaration. */
function moduleScope(program: Node): Scope {
	const scope: Scope = {
		parent: undefined,
		names: new Map(),
		start: program.start,
		end: program.end,
	};
	for (const statement of nodes(program.body)) {
		const exported =
			statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration";
		const declaration = exported ? statement.declaration : statement;
		if (statement.type === "ImportDeclaration") {
			for (const specifier of nodes(statement.specifiers)) {
				if (isNode(specifier.local)) {
					scope.names.set(String(specifier.local.name), { kind: "import", statement, specifier });
				}
			}
		} else if (isNode(declaration) && declaration.type === "VariableDeclaration") {
			declareVariables(declaration, scope, local(declaration));
		} else if (isNode(declaration) && isNode(declaration.id)) {
			scope.names.set(String(declaration.id.name), local(declaration));
		}
	}
	declareVars(program.body, scope);
	return scope;
}

function child(node: Node, parent: Scope): Scope {
	return { parent, names: new Map(), start: node.start, end: node.end };
}

/** The scope that declares a name, and its binding, or `undefined` for a global. */
function lookup(name: string, scope: Scope): { binding: Binding; scope: Scope } | undefined {
	for (let current: Scope | undefined = scope; current != null; current = current.parent) {
		const binding = current.names.get(name);
		if (binding != null) {
			return { binding, scope: current };
		}
	}
	return undefined;
}

/** Records a read of the name of `node`, an identifier. */
function reference(node: Node, scope: Scope, walk: Walk): void {
	const name = String(node.name);
	const found = lookup(name, scope);
	walk.references.push({ name, at: node.start, binding: found?.binding, scope: found?.scope });
}

/** Walks the default values and computed keys of a binding pattern. Its names are bindings, not references. */
function walkPattern(node: unknown, scope: Scope, walk: Walk): void {
	if (!isNode(node)) {
		return;
	}
	if (node.type === "AssignmentPattern") {
		walkPattern(node.left, scope, walk);
		visit(node.right, scope, walk);
	} else if (node.type === "RestElement") {
		walkPattern(node.argument, scope, walk);
	} else if (node.type === "ArrayPattern") {
		for (const element of nodes(node.elements)) {
			walkPattern(element, scope, walk);
		}
	} else if (node.type === "ObjectPattern") {
		for (const property of nodes(node.properties)) {
			if (property.computed === true) {
				visit(property.key, scope, walk);
			}
			walkPattern(
				property.type === "RestElement" ? property.argument : property.value,
				scope,
				walk,
			);
		}
	}
}

/** Whether a call's callee is `route`, `layout`, or `resource` from ebi, and not a local of the same name. */
function isRouteCall(node: Node, scope: Scope, walk: Walk): boolean {
	const callee = unwrap(node.callee);
	const root =
		isNode(callee) && callee.type === "MemberExpression" ? unwrap(callee.object) : callee;
	if (!isNode(root) || root.type !== "Identifier") {
		return false;
	}
	const found = lookup(String(root.name), scope);
	return found?.scope === walk.module && found.binding.kind === "import";
}

/**
 * Whether code reads the receiver or the class of the code around it: `this` or `new.target` in it
 * or in an arrow in it, or a private name such as `#kind`. A function in it has its own receiver.
 */
function readsReceiver(node: unknown, { top }: { top: boolean }): boolean {
	if (Array.isArray(node)) {
		return node.some((item) => readsReceiver(item, { top }));
	}
	if (!isNode(node)) {
		return false;
	}
	if (
		node.type === "PrivateIdentifier" ||
		node.type === "ThisExpression" ||
		node.type === "Super" ||
		(node.type === "MetaProperty" && isNode(node.meta) && node.meta.name === "new")
	) {
		return node.type === "PrivateIdentifier" || node.type === "Super" || top;
	}
	const own = node.type === "FunctionExpression" || node.type === "FunctionDeclaration";
	return Object.entries(node).some(
		([field, value]) =>
			field !== "type" && typeof value === "object" && readsReceiver(value, { top: top && !own }),
	);
}

/**
 * Whether a `prefetch` value can move: a function or a method that reads no receiver or class of
 * the code around it, or an import. Why not `api.plan`: the route reads the property when the
 * routes file makes it, and a chunk would read it later.
 */
function movable(value: unknown, scope: Scope, walk: Walk): boolean {
	const node = unwrap(value);
	if (!isNode(node)) {
		return false;
	}
	if (node.type === "Identifier") {
		const found = lookup(String(node.name), scope);
		return found?.scope === walk.module && found.binding.kind === "import";
	}
	if (node.type === "FunctionExpression") {
		return !readsReceiver([node.params, node.body], { top: false });
	}
	return node.type === "ArrowFunctionExpression" && !readsReceiver(node, { top: true });
}

/** Records each `prefetch` in the options of a route call that can move. */
function findTargets(node: Node, scope: Scope, walk: Walk): void {
	const index = optionsIndex(node.callee, walk.functions);
	if (index == null || !isRouteCall(node, scope, walk)) {
		return;
	}
	const all: unknown[] = Array.isArray(node.arguments) ? node.arguments : [];
	const routeId = staticString(unwrap(all[0])) ?? "?";
	for (const options of optionObjects(all[index])) {
		for (const property of nodes(options.properties)) {
			if (
				property.type === "Property" &&
				property.kind === "init" &&
				keyName(property) === "prefetch" &&
				isNode(property.value) &&
				movable(property.value, scope, walk)
			) {
				walk.targets.push({ property, value: property.value, routeId });
			}
		}
	}
}

/** Walks each field of a node that can hold a value. */
function visitFields(node: Node, scope: Scope, walk: Walk): void {
	for (const [field, value] of Object.entries(node)) {
		if (!TYPE_FIELDS.has(field) && typeof value === "object") {
			visit(value, scope, walk);
		}
	}
}

/**
 * Why two scopes: the defaults of the parameters run before the body, so they do not see the
 * body's declarations.
 */
function visitFunction(node: Node, scope: Scope, walk: Walk): void {
	const params = child(node, scope);
	if (node.type !== "FunctionDeclaration" && isNode(node.id)) {
		params.names.set(String(node.id.name), local(node));
	}
	if (node.type !== "ArrowFunctionExpression") {
		params.names.set("arguments", local(node));
	}
	for (const name of nodes(node.params).flatMap((param) => patternNames(param))) {
		params.names.set(name, local(node));
	}
	for (const param of nodes(node.params)) {
		walkPattern(param, params, walk);
	}
	const { body } = node;
	if (isNode(body) && body.type === "BlockStatement") {
		const inner = child(body, params);
		declareVars(body.body, inner);
		declareLexical(nodes(body.body), inner);
		visit(body.body, inner, walk);
	} else {
		visit(body, params, walk);
	}
}

function visitBlock(node: Node, scope: Scope, walk: Walk): void {
	const inner = child(node, scope);
	// Why: a class's static block is the scope of its own `var` declarations.
	if (node.type === "StaticBlock") {
		declareVars(node.body, inner);
	}
	declareLexical(nodes(node.body), inner);
	visit(node.body, inner, walk);
}

function visitFor(node: Node, scope: Scope, walk: Walk): void {
	const inner = child(node, scope);
	declareLexical(nodes(node.type === "ForStatement" ? node.init : node.left), inner);
	visitFields(node, inner, walk);
}

function visitClass(node: Node, scope: Scope, walk: Walk): void {
	visit(node.superClass, scope, walk);
	const inner = child(node, scope);
	if (node.type === "ClassExpression" && isNode(node.id)) {
		inner.names.set(String(node.id.name), local(node));
	}
	visit(node.body, inner, walk);
}

function visitMember(node: Node, scope: Scope, walk: Walk): void {
	if (node.computed === true) {
		visit(node.key ?? node.property, scope, walk);
	}
	visit(node.type === "MemberExpression" ? node.object : node.value, scope, walk);
}

const skip: Visitor = () => {
	// A label, a `break`, an `import.meta`, or a declaration that the module scope already holds.
};

/** The visitors of the nodes whose names or scopes need care. Each other node visits its fields. */
const VISITORS: Record<string, Visitor> = {
	Identifier: reference,
	// Why: a tag that starts with a capital letter, such as `<Widget />`, reads a name.
	JSXIdentifier: (node, scope, walk) => {
		if (/^[\p{Lu}_$]/u.test(String(node.name))) {
			reference(node, scope, walk);
		}
	},
	// Why the object at any case: `<icons.Add />` reads `icons`.
	JSXMemberExpression: (node, scope, walk) => {
		const { object } = node;
		if (isNode(object) && object.type === "JSXIdentifier") {
			reference(object, scope, walk);
		} else {
			visit(object, scope, walk);
		}
	},
	JSXAttribute: (node, scope, walk) => {
		visit(node.value, scope, walk);
	},
	JSXNamespacedName: skip,
	ImportDeclaration: skip,
	ExportAllDeclaration: skip,
	MetaProperty: skip,
	BreakStatement: skip,
	ContinueStatement: skip,
	LabeledStatement: (node, scope, walk) => {
		visit(node.body, scope, walk);
	},
	FunctionDeclaration: visitFunction,
	FunctionExpression: visitFunction,
	ArrowFunctionExpression: visitFunction,
	ClassDeclaration: visitClass,
	ClassExpression: visitClass,
	MethodDefinition: visitMember,
	PropertyDefinition: visitMember,
	AccessorProperty: visitMember,
	Property: visitMember,
	MemberExpression: visitMember,
	BlockStatement: visitBlock,
	StaticBlock: visitBlock,
	ForStatement: visitFor,
	ForInStatement: visitFor,
	ForOfStatement: visitFor,
	SwitchStatement: (node, scope, walk) => {
		visit(node.discriminant, scope, walk);
		const inner = child(node, scope);
		declareLexical(
			nodes(node.cases).flatMap((item) => nodes(item.consequent)),
			inner,
		);
		visit(node.cases, inner, walk);
	},
	CatchClause: (node, scope, walk) => {
		const inner = child(node, scope);
		for (const name of patternNames(node.param)) {
			inner.names.set(name, local(node));
		}
		walkPattern(node.param, inner, walk);
		visit(node.body, inner, walk);
	},
	VariableDeclarator: (node, scope, walk) => {
		walkPattern(node.id, scope, walk);
		visit(node.init, scope, walk);
	},
	ExportNamedDeclaration: (node, scope, walk) => {
		visit(node.declaration, scope, walk);
		if (node.source == null) {
			visit(
				nodes(node.specifiers).map((specifier) => specifier.local),
				scope,
				walk,
			);
		}
	},
	CallExpression: (node, scope, walk) => {
		findTargets(node, scope, walk);
		visitFields(node, scope, walk);
	},
};

/** Walks code and records each name that it reads, with the scope that declares the name. */
function visit(node: unknown, scope: Scope, walk: Walk): void {
	if (Array.isArray(node)) {
		for (const item of node) {
			visit(item, scope, walk);
		}
		return;
	}
	if (!isNode(node) || (node.type.startsWith("TS") && !TS_EXPRESSIONS.has(node.type))) {
		return;
	}
	(VISITORS[node.type] ?? visitFields)(node, scope, walk);
}

/** The units of `text` that are not line breaks: the room for a replacement that keeps the breaks. */
function room(text: string): number {
	return text.split("").filter((unit) => !LINE_TERMINATORS.has(unit)).length;
}

/** `text`, then spaces, with the line breaks of `original` that `text` lacks, so the length and the line count stay. */
function pad(text: string, original: string): string {
	let have = 0;
	for (const unit of text.split("")) {
		have += LINE_TERMINATORS.has(unit) ? 1 : 0;
	}
	let breaks = "";
	for (const unit of original.split("")) {
		if (LINE_TERMINATORS.has(unit)) {
			if (have > 0) {
				have -= 1;
			} else {
				breaks += unit;
			}
		}
	}
	return text + breaks + " ".repeat(original.length - text.length - breaks.length);
}

function within(at: number, ranges: readonly Node[]): boolean {
	return ranges.some((range) => at >= range.start && at < range.end);
}

/** The clause of an import of one specifier, such as `* as api` or `{ list as all }`. */
function importClause(specifier: Node, code: string): string {
	const name = isNode(specifier.local) ? String(specifier.local.name) : "";
	if (specifier.type === "ImportDefaultSpecifier") {
		return name;
	}
	return specifier.type === "ImportNamespaceSpecifier"
		? `* as ${name}`
		: `{ ${code.slice(specifier.start, specifier.end)} }`;
}

/** The import of one binding, with the attributes of its declaration. */
function importStatement({ statement, specifier }: Binding, code: string): string {
	const source = isNode(statement.source)
		? code.slice(statement.source.start, statement.source.end)
		: '""';
	const attributes = nodes(statement.attributes)
		.map((attribute) => code.slice(attribute.start, attribute.end))
		.join(", ");
	const tail = attributes === "" ? "" : ` with { ${attributes} }`;
	const clause = specifier == null ? "" : importClause(specifier, code);
	return `import ${clause} from ${source}${tail};`;
}

/** The code of a chunk: the imports that it reads, then `export default` of the value. */
function chunkCode({ property, value }: Target, bindings: Set<Binding>, code: string): string {
	const sorted = [...bindings].toSorted(
		(first, second) => (first.specifier?.start ?? 0) - (second.specifier?.start ?? 0),
	);
	const fn = unwrap(value);
	const body = code.slice(value.start, value.end);
	// Why: the value of a method, such as `prefetch({ params }) {}`, starts at its parameters.
	const exported =
		property.method === true && isNode(fn)
			? `${fn.async === true ? "async " : ""}function${fn.generator === true ? "*" : ""} ${body}`
			: `(${body})`;
	return [
		...sorted.map((binding) => importStatement(binding, code)),
		`export default ${exported};`,
		"",
	].join("\n");
}

/**
 * The import declaration without the specifiers in `gone`, as short as the source allows, or `;`
 * when none is left. Why `;`: a blank can join the statement before it to the one after it.
 */
function trimmedImport(statement: Node, gone: Node[], code: string): string {
	const kept = nodes(statement.specifiers).filter((specifier) => !gone.includes(specifier));
	if (kept.length === 0 || !isNode(statement.source)) {
		return ";";
	}
	const text = (node: Node): string => code.slice(node.start, node.end);
	const named = kept.filter((specifier) => specifier.type === "ImportSpecifier");
	const clause = [
		...kept.filter((specifier) => specifier.type !== "ImportSpecifier").map((node) => text(node)),
		...(named.length === 0 ? [] : [`{${named.map((node) => text(node)).join(",")}}`]),
	].join(",");
	return `import ${clause} from${code.slice(statement.source.start, statement.end)}`;
}

/** Each name in the program, so that a stub name can avoid them all. */
function allNames(node: unknown, names: Set<string>): Set<string> {
	if (Array.isArray(node)) {
		for (const item of node) {
			allNames(item, names);
		}
	} else if (isNode(node)) {
		if (typeof node.name === "string") {
			names.add(node.name);
		}
		for (const [field, value] of Object.entries(node)) {
			if (field !== "type" && typeof value === "object") {
				allNames(value, names);
			}
		}
	}
	return names;
}

export type PrefetchSplit = {
	/** The routes file, with each moved `prefetch` replaced by a stub that loads its chunk. */
	code: string;
	/** The code of each chunk, in the order of the routes file. */
	chunks: string[];
	/** The id of the route of each chunk, or `?` for a route call that does not spell it out. */
	routeIds: string[];
};

type Options = {
	filename: string;
	isEbi: (source: string) => boolean;
	/** The module type that the bundler gives, such as `ts` for a virtual module. */
	moduleType?: string | undefined;
	/** The id of the module that holds a chunk, from its code. */
	chunkId: (chunk: string) => string;
};

type Parsed = { program: Node; walk: Walk };

function parse(code: string, { filename, isEbi, moduleType }: Options): Parsed | undefined {
	const file = filename.replace(/\?.*$/su, "");
	const lang = LANGS[moduleType ?? path.extname(file).slice(1)] ?? "jsx";
	const parsed = parseSync(filename, code, { lang });
	const [error] = parsed.errors;
	if (error != null) {
		throw new SyntaxError(`${filename}: ${error.codeframe ?? error.message}`);
	}
	const { program } = parsed;
	if (!isNode(program)) {
		return undefined;
	}
	const module = moduleScope(program);
	const walk: Walk = {
		code,
		functions: routeFunctions(program, isEbi),
		module,
		references: [],
		targets: [],
	};
	visit(program.body, module, walk);
	return { program, walk };
}

/**
 * The imports that the code of a target reads. Throws `EBI_PREFETCH_CLOSURE` for a name of another
 * scope, or a module-level name that is not an import.
 */
function imports(target: Target, walk: Walk, filename: string): Set<Binding> {
	const found = new Set<Binding>();
	const range = target.value;
	for (const { name, at, binding, scope } of walk.references) {
		const inside =
			scope != null &&
			scope !== walk.module &&
			scope.start >= range.start &&
			scope.end <= range.end;
		if (at >= range.start && at < range.end && binding != null && !inside) {
			if (scope !== walk.module || binding.kind !== "import") {
				throw new EbiError({
					code: "EBI_PREFETCH_CLOSURE",
					detail: `${filename}: the \`prefetch\` of route \`${target.routeId}\` reads \`${name}\``,
				});
			}
			found.add(binding);
		}
	}
	return found;
}

/**
 * Moves the `prefetch` of each route into a chunk: the imports that it reads, and `export default`
 * of its value. `chunkId` names the module that the stub imports. Imports that only the moved code
 * reads leave the routes file. Throws `EBI_PREFETCH_CLOSURE` for a `prefetch` that reads a local
 * name that is not an import. Returns `undefined` for a file with no `prefetch` to move.
 *
 * @example
 * splitPrefetch('import { route } from "@ngrok/ebi";\nimport { q } from "./q";\nexport default [route("a", "/a", { prefetch: q })];', { filename: "routes.ts", isEbi: (source) => source === "@ngrok/ebi", chunkId: () => "./routes.ts?ebi-prefetch=1" });
 * // => { code: the file with `...$0()` for the property and `;` for the import, chunks: ['import { q } from "./q";\nexport default (q);\n'] }
 */
export function splitPrefetch(code: string, options: Options): PrefetchSplit | undefined {
	const { filename, chunkId } = options;
	const parsed = code.includes("prefetch") ? parse(code, options) : undefined;
	if (parsed == null) {
		return undefined;
	}
	const { program, walk } = parsed;
	const names = allNames(program, new Set());
	let prefix = "$";
	while (
		[...names].some(
			(name) => name.startsWith(prefix) && /^[\da-z]/u.test(name.slice(prefix.length)),
		)
	) {
		prefix = `_${prefix}`;
	}
	// Why the length check: a stub that does not fit in its property leaves the `prefetch` in place.
	const targets = walk.targets
		.map((target, index) => ({ ...target, name: `${prefix}${index.toString(36)}` }))
		.filter(
			({ property, name }) =>
				`...${name}()`.length <= room(code.slice(property.start, property.end)),
		);
	if (targets.length === 0) {
		return undefined;
	}
	const moved = new Set<Binding>();
	const edits: [Node, string][] = [];
	const chunks: string[] = [];
	const stubs = targets.map((target) => {
		const found = imports(target, walk, filename);
		for (const binding of found) {
			moved.add(binding);
		}
		const chunk = chunkCode(target, found, code);
		chunks.push(chunk);
		edits.push([target.property, `...${target.name}()`]);
		const load = `() => import(${JSON.stringify(chunkId(chunk))}).then((chunk) => (loaded = chunk))`;
		// Why `function` and `call`: the router calls `prefetch` as a method of the route. Why no global,
		// such as `Object`: the routes file can declare a name that hides it. Why `__ebiLoad`: the router
		// loads only the chunks of these stubs, and an app's function can have a `load`. Why the stub
		// keeps the chunk: an `import()` of a loaded module settles only in a later task, after the
		// frame of a click, so the data request of a click with no hover started about 10 ms late. An
		// async function runs the loaded `prefetch` in the caller's task, and a `prefetch` that throws
		// rejects, as it does after a load. A chunk that fails to load runs no `prefetch`.
		return `function ${target.name}() { let loaded; const load = ${load}; const prefetch = async function (args) { let chunk = loaded; if (!chunk) { try { chunk = await load(); } catch { return; } } return chunk.default?.call(this, args); }; prefetch.__ebiLoad = load; return { prefetch }; }`;
	});

	const removed: Node[] = targets.map(({ property }) => property);
	const leaves = (binding: Binding): boolean =>
		moved.has(binding) &&
		walk.references.every((item) => item.binding !== binding || within(item.at, removed));
	for (const statement of nodes(program.body).filter((item) => item.type === "ImportDeclaration")) {
		const gone = nodes(statement.specifiers).filter((specifier) =>
			[...moved].some((binding) => binding.specifier === specifier && leaves(binding)),
		);
		const trimmed = gone.length === 0 ? undefined : trimmedImport(statement, gone, code);
		// Why the length check: an import that does not shrink stays whole, and the bundler drops what it does not use.
		if (trimmed != null && trimmed.length <= statement.end - statement.start) {
			edits.push([statement, trimmed]);
		}
	}

	const parts: string[] = [];
	let at = 0;
	for (const [node, text] of edits.toSorted((first, second) => first[0].start - second[0].start)) {
		if (node.start >= at) {
			parts.push(code.slice(at, node.start), pad(text, code.slice(node.start, node.end)));
			at = node.end;
		}
	}
	parts.push(code.slice(at), "\n", stubs.join("\n"), "\n");
	return { code: parts.join(""), chunks, routeIds: targets.map((target) => target.routeId) };
}
