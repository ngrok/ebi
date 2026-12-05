import { describe, expect, it } from "vitest";

import type { NavPayload } from "../core/routes.ts";
import { payloadResponse } from "./transport.ts";

/** A Flight encoder that records its calls and sends one byte. */
function flightSpy(): {
	calls: NavPayload[];
	flight: (payload: NavPayload) => ReadableStream<Uint8Array>;
} {
	const calls: NavPayload[] = [];
	return {
		calls,
		flight: (payload) => {
			calls.push(payload);
			return new Blob(["F"]).stream();
		},
	};
}

describe("payloadResponse", () => {
	it.each<[string, NavPayload, string]>([
		[
			"a redirect",
			{ segments: [], redirect: "/login?next=%2F", reload: true },
			'{"segments":[],"redirect":"/login?next=%2F","reload":true}',
		],
		[
			"a fetcher's action data",
			{ segments: [], actionData: { added: 2, tags: ["a"], none: null }, revalidate: true },
			'{"segments":[],"actionData":{"added":2,"tags":["a"],"none":null},"revalidate":true}',
		],
		["an action with no data", { segments: [], actionData: undefined }, '{"segments":[]}'],
		[
			"an action whose data is null",
			{ segments: [], actionData: null },
			'{"segments":[],"actionData":null}',
		],
	])("sends %s as JSON text, with no Flight encode", async (_name, payload, text) => {
		const { calls, flight } = flightSpy();
		const response = payloadResponse(payload, flight);

		expect(response.headers.get("content-type")).toBe("application/vnd.ebi+json;charset=utf-8");
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		await expect(response.text()).resolves.toBe(text);
		expect(calls).toStrictEqual([]);
	});

	it.each<[string, NavPayload]>([
		["a segment", { segments: [{ id: "home", key: "home@/", element: "page" }] }],
		["a `Date` in the action data", { segments: [], actionData: { at: new Date(0) } }],
		["`undefined` inside the action data", { segments: [], actionData: { error: undefined } }],
		["a `Map` as the action data", { segments: [], actionData: new Map([["a", 1]]) }],
	])("sends an answer with %s as Flight", async (_name, payload) => {
		const { calls, flight } = flightSpy();
		const response = payloadResponse(payload, flight);

		expect(response.headers.get("content-type")).toBe("text/x-component;charset=utf-8");
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		await expect(response.text()).resolves.toBe("F");
		expect(calls).toStrictEqual([payload]);
	});
});
