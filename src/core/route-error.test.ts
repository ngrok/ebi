import { describe, expect, it } from "vitest";

import { EbiError } from "./errors.ts";
import { decodeErrorDigest, errorDigest, routeErrorOf, statusOf } from "./route-error.ts";

describe("routeErrorOf", () => {
	it("describes a thrown object with no prototype in dev instead of throwing", () => {
		expect(routeErrorOf(Object.create(null), { dev: true })).toStrictEqual({
			kind: "error",
			message: "[object Object]",
		});
	});

	it("keeps the status of a thrown response and names it", () => {
		const error = routeErrorOf(new Response(null, { status: 404 }), { dev: false });

		expect(error).toStrictEqual({ kind: "response", status: 404, statusText: "Not Found" });
		expect(statusOf(error)).toBe(404);
	});

	it("hides an error's message in production and keeps it in development", () => {
		const thrown = new Error("password=hunter2");

		expect(routeErrorOf(thrown, { dev: false })).toStrictEqual({
			kind: "error",
			message: "Unexpected Server Error",
		});
		expect(routeErrorOf(thrown, { dev: true })).toMatchObject({ message: "password=hunter2" });
		expect(statusOf(routeErrorOf(thrown, { dev: true }))).toBe(500);
	});

	it("reads a response back from the digest that crossed the Flight stream", () => {
		const digest = errorDigest(new Response(null, { status: 403 }));
		const decoded = routeErrorOf(Object.assign(new Error("hidden"), { digest }), { dev: false });

		expect(decoded).toStrictEqual({ kind: "response", status: 403, statusText: "Forbidden" });
	});

	it("turns invalid search params into a 400 with their issues, in production too", () => {
		const thrown = Object.assign(
			new EbiError({ code: "EBI_SEARCH_INVALID", detail: "route `x`" }),
			{
				issues: [{ message: "Invalid option" }],
			},
		);

		expect(routeErrorOf(thrown, { dev: false })).toStrictEqual({
			kind: "response",
			status: 400,
			statusText: "Bad Request",
			data: { issues: [{ message: "Invalid option" }] },
		});
	});

	it("gives other errors no digest of its own", () => {
		expect(errorDigest(new Error("boom"))).toBeUndefined();
		expect(decodeErrorDigest("1234567")).toBeUndefined();
	});
});
