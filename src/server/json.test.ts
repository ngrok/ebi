import { describe, expect, it } from "vitest";

import { isJson } from "./json.ts";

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

	it("refuses a cycle, and does not overflow the stack", () => {
		const row: { self?: unknown } = {};
		row.self = [row];

		expect(isJson(row)).toBe(false);
	});
});
