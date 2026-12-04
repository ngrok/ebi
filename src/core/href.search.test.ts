import { describe, expect, it } from "vitest";

import { routeSearch, searchRecord } from "./href.js";
import { route } from "./routes.js";

describe("searchRecord with a param named as an `Object.prototype` member", () => {
	it("reads the param as a string, not as the inherited member", () => {
		const record = searchRecord("?constructor=a&toString=b&valueOf=c&hasOwnProperty=d");

		expect(record).toStrictEqual({
			constructor: "a",
			toString: "b",
			valueOf: "c",
			hasOwnProperty: "d",
		});
	});

	it("reads a param that repeats as an array of its values only", () => {
		expect(searchRecord("?constructor=a&constructor=b").constructor).toStrictEqual(["a", "b"]);
	});

	it("keeps each value of a param that repeats, in the order of the query", () => {
		expect(searchRecord("?tag=a&page=2&tag=b&tag=c")).toStrictEqual({
			tag: ["a", "b", "c"],
			page: "2",
		});
	});

	it("keeps a `__proto__` param as a value, and leaves the record's prototype as it is", () => {
		const record = searchRecord("?__proto__=a&region=eu");

		expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
		expect(Object.entries(record)).toStrictEqual([
			["__proto__", "a"],
			["region", "eu"],
		]);
	});

	it("gives a page with no schema only strings and arrays of strings", () => {
		const page = route("list", "/list", { server: true });
		const values = Object.values(routeSearch(page, "?toString=1&constructor=2") as object);

		expect(values).toStrictEqual(["1", "2"]);
	});
});
