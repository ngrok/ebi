/**
 * Whether `JSON.parse(JSON.stringify(value))` gives the value back: a string, a boolean, a finite
 * number but `-0`, `null`, an array with no hole, or a plain object, with no cycle. Not a `bigint`,
 * a `Date`, a `Map`, `undefined`, a class instance, or an object with a symbol key, such as an
 * iterable, which JSON changes or does not hold.
 *
 * @example
 * isJson({ id: "ep_1", tags: ["a"] }); // => true
 * isJson({ at: new Date() }); // => false
 */
export function isJson(
	value: unknown,
	/** The objects that hold `value`. One of them inside itself is a cycle. */
	parents = new Set<object>(),
): boolean {
	if (typeof value === "string" || typeof value === "boolean") {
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
	if (parents.has(value)) {
		return false;
	}
	let items: unknown[];
	if (Array.isArray(value)) {
		// Why each key: JSON writes a hole as `null`, and it drops a property that is not an index.
		const keys = Object.keys(value);
		if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) {
			return false;
		}
		items = value;
	} else {
		const prototype: unknown = Object.getPrototypeOf(value);
		if (prototype != null && prototype !== Object.prototype) {
			return false;
		}
		items = Object.values(value);
	}
	// Why: JSON drops a symbol key, and Flight sends an object with `Symbol.iterator` as an array.
	if (Object.getOwnPropertySymbols(value).length > 0) {
		return false;
	}
	parents.add(value);
	const plain = items.every((item) => isJson(item, parents));
	parents.delete(value);
	return plain;
}
