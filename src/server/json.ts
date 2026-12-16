/** The state of one `isJson` call: the objects that hold the value, and with `exact`, each object so far. */
type Walk = { parents: Set<object>; seen: Set<object> | undefined };

/**
 * Whether an array has no hole and no property that is not an index, or an object is plain. Why
 * each key of an array: JSON writes a hole as `null`, and it drops a property that is not an index.
 */
function hasJsonShape(value: object, { exact }: { exact: boolean }): boolean {
	if (Array.isArray(value)) {
		const keys = Object.keys(value);
		return keys.length === value.length && keys.every((key, index) => key === String(index));
	}
	const prototype: unknown = Object.getPrototypeOf(value);
	return prototype === Object.prototype || (prototype == null && !exact);
}

/**
 * The value of each own property, or `undefined` when one is an accessor, is not enumerable, or has
 * the key `__proto__`. Why the descriptors: the check then runs no getter.
 */
function ownData(value: object): unknown[] | undefined {
	// Why: the `length` of an array is its own property, and it is not enumerable.
	const names = Object.getOwnPropertyNames(value).filter(
		(name) => !(name === "length" && Array.isArray(value)),
	);
	const items: unknown[] = [];
	for (const name of names) {
		const descriptor = Object.getOwnPropertyDescriptor(value, name);
		if (name === "__proto__" || descriptor?.enumerable !== true || !("value" in descriptor)) {
			return undefined;
		}
		items.push(descriptor.value);
	}
	return items;
}

function holds(value: unknown, walk: Walk): boolean {
	if (typeof value === "string") {
		// Why: Flight and the HTML send text as UTF-8, which gives U+FFFD for a lone surrogate. JSON
		// keeps it, so the browser's text differs from the HTML's, and hydration fails.
		return value.isWellFormed();
	}
	if (typeof value === "boolean") {
		return true;
	}
	if (typeof value === "number") {
		return Number.isFinite(value) && !Object.is(value, -0);
	}
	if (typeof value !== "object") {
		return false;
	}
	// Why `null` only: the type of `undefined` is not `object`.
	if (value == null) {
		return true;
	}
	const exact = walk.seen != null;
	if (
		walk.parents.has(value) ||
		walk.seen?.has(value) === true ||
		!hasJsonShape(value, { exact })
	) {
		return false;
	}
	walk.seen?.add(value);
	// Why: JSON drops a symbol key, and Flight sends an object with `Symbol.iterator` as an array.
	if (Object.getOwnPropertySymbols(value).length > 0) {
		return false;
	}
	const items = exact ? ownData(value) : Object.values(value);
	if (items == null) {
		return false;
	}
	walk.parents.add(value);
	const plain = items.every((item) => holds(item, walk));
	walk.parents.delete(value);
	return plain;
}

function copyOf(value: unknown): unknown {
	if (typeof value !== "object" || value == null) {
		return value;
	}
	if (Array.isArray(value)) {
		// Why a spread and then a write to each index: the array has its size at once. With `push`
		// on an empty array, the copy took a third more time.
		const source: readonly unknown[] = value;
		const items = [...source];
		for (let index = 0; index < items.length; index += 1) {
			items[index] = copyOf(items[index]);
		}
		return items;
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an object of JSON has string keys.
	const source = value as Record<string, unknown>;
	const copy: Record<string, unknown> = {};
	for (const key of Object.keys(source)) {
		if (key === "__proto__") {
			// Why: an assignment to this key sets the prototype of the copy, and `JSON.parse` makes it
			// an own property.
			Object.defineProperty(copy, key, {
				value: copyOf(source[key]),
				writable: true,
				enumerable: true,
				configurable: true,
			});
		} else {
			copy[key] = copyOf(source[key]);
		}
	}
	return copy;
}

/**
 * A copy of a value that `JSON.parse` returned: each array and each object of the copy is new, so a
 * write to the copy does not change `value`. Why not `structuredClone`: for the postponed state of
 * a PPR shell, it took 24 µs, and this function took 3 µs.
 *
 * @example
 * const state = cloneJson(shell.postponed);
 * // React can now write to `state`, and the next request gets its own copy.
 */
export function cloneJson<T>(value: T): T {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the copy has the shape of `value`.
	return copyOf(value) as T;
}

/**
 * Whether `JSON.parse(JSON.stringify(value))` gives the value back: a string, a boolean, a finite
 * number but `-0`, `null`, an array with no hole, or a plain object, with no cycle. Not a `bigint`,
 * a `Date`, a `Map`, `undefined`, a class instance, or an object with a symbol key, such as an
 * iterable, which JSON changes or does not hold. Not a string with a lone surrogate either: JSON
 * keeps it, but the HTML of a render holds U+FFFD in its place, so hydration fails.
 *
 * With `exact`, the browser also gets from the JSON text what it gets from Flight, and the check
 * runs no code of the value. It then refuses one object in two places, which Flight sends as one
 * object; an object with no prototype, which Flight refuses; an own `__proto__` key, which Flight
 * drops; and an accessor or a property that is not enumerable, such as a hidden `toJSON` or `then`,
 * which JSON and Flight read in different ways.
 *
 * @example
 * isJson({ id: "ep_1", tags: ["a"] }); // => true
 * isJson({ at: new Date() }); // => false
 * isJson(((row) => [row, row])({ id: 1 }), { exact: true }); // => false
 */
export function isJson(value: unknown, { exact = false }: { exact?: boolean } = {}): boolean {
	return holds(value, { parents: new Set(), seen: exact ? new Set() : undefined });
}
