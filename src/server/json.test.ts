import { describe, expect, it } from "vitest";

import { cloneJson, isJson } from "./json.ts";

const shared = { id: 1 };

describe("isJson", () => {
	it.each([
		["a tree of JSON values", { id: "ep_1", ok: true, count: 2, none: null, list: [1, [2]] }],
		["one object in two places", ((row) => [row, row])({ id: 1 })],
		["an object with no prototype", Object.assign(Object.create(null) as object, { id: 1 })],
	])("takes %s", (_name, value) => {
		expect(isJson(value)).toBe(true);
	});

	it.each([
		["`undefined` in an object", { id: undefined }],
		["`undefined` in an array", [undefined]],
		["a hole in an array", Object.assign([], { 0: 1, 2: 3 })],
		["a property on an array", Object.assign([1], { extra: 1 })],
		["a string with a lone surrogate", { name: "a\uD800" }],
		["a hole in an array with a property", Object.assign([], { 1: 1, extra: 1 })],
		[
			"a plain object that is an iterable",
			{
				*[Symbol.iterator](): Generator<number> {
					yield 1;
				},
			},
		],
		["a symbol key on an array", Object.assign([1], { [Symbol("x")]: 1 })],
		["`-0`", { value: -0 }],
		["`NaN`", [Number.NaN]],
		["a `bigint`", { value: 1n }],
		["a `Date`", { at: new Date(0) }],
		["a `Map`", new Map()],
		["a `URLSearchParams`", new URLSearchParams("x=1")],
		["a class instance", new Error("row")],
		["a function", { toJSON: () => 1 }],
		["a symbol", [Symbol("x")]],
	])("refuses %s", (_name, value) => {
		expect(isJson(value)).toBe(false);
	});

	it.each([
		["a tree of JSON values", { id: "ep_1", ok: true, none: null, list: [1, [{ deep: "x" }]] }],
		["two objects with the same fields", [{ id: 1 }, { id: 1 }]],
	])("with `exact`, takes %s", (_name, value) => {
		expect(isJson(value, { exact: true })).toBe(true);
	});

	it.each([
		["one object in two places", { rows: [shared], selected: shared }],
		["an object with no prototype", Object.assign(Object.create(null) as object, { id: 1 })],
		["an own `__proto__` key", JSON.parse('{"__proto__":1}') as unknown],
		["a hidden `toJSON`", Object.defineProperty({ id: 1 }, "toJSON", { value: () => 12n })],
		// oxlint-disable-next-line unicorn/no-thenable -- the check must refuse such an object, which Flight reads as a promise.
		["a hidden `then`", Object.defineProperty({ id: 1 }, "then", { value: () => 42 })],
		["a hidden property on an array", Object.defineProperty([1], "extra", { value: 1 })],
		["a cycle", ((row: { self?: unknown }) => Object.assign(row, { self: [row] }))({})],
	])("with `exact`, refuses %s", (_name, value) => {
		expect(isJson(value, { exact: true })).toBe(false);
	});

	it("with `exact`, refuses a getter and does not run it", () => {
		let reads = 0;
		const value = {
			get count(): number {
				reads += 1;
				return reads;
			},
		};

		expect(isJson({ nested: [value] }, { exact: true })).toBe(false);
		expect(reads).toBe(0);
	});

	it("refuses a cycle, and does not overflow the stack", () => {
		const row: { self?: unknown } = {};
		row.self = [row];

		expect(isJson(row)).toBe(false);
	});
});

describe("cloneJson", () => {
	it("gives the value that `JSON.parse` gives for the same text", () => {
		const text =
			'{"id":"ep_1","ok":true,"count":2,"none":null,"list":[1,[2,{"deep":[]}]],"map":{}}';

		expect(cloneJson<unknown>(JSON.parse(text))).toStrictEqual(JSON.parse(text));
	});

	it("shares no array and no object with the value", () => {
		const value: { nodes: string[][]; resources: Record<string, string[]> } = {
			nodes: [["a"], ["b"]],
			resources: { "/a.js": [""] },
		};
		const copy = cloneJson(value);
		// React removes a node from a list, and adds a resource, while it resumes.
		copy.nodes[1]?.pop();
		copy.nodes.shift();
		copy.resources["/a.js"]?.push("late");
		copy.resources["/b.js"] = [""];

		expect(value).toStrictEqual({ nodes: [["a"], ["b"]], resources: { "/a.js": [""] } });
	});

	it("keeps a `__proto__` key as an own property", () => {
		const resources: unknown = JSON.parse('{"__proto__":{"polluted":true}}');
		const copy = cloneJson({ resources });

		expect(copy).toStrictEqual({ resources });
		expect(Object.getPrototypeOf(copy.resources)).toBe(Object.prototype);
		expect(Reflect.get({}, "polluted")).toBeUndefined();
	});
});
