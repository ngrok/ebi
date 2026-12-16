import { describe, expect, it } from "vitest";

import type { NavPayload } from "../core/routes.ts";
import { PAYLOAD_ACCEPT } from "../core/transport.ts";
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

/** A request of the router, or with `accept`, of another client. */
function requestWith(accept: string | null = PAYLOAD_ACCEPT): Request {
	return new Request("https://app.example/tally", {
		headers: accept == null ? {} : { accept },
	});
}

const row = { id: 1 };

describe("payloadResponse", () => {
	it.each<[string, NavPayload, unknown]>([
		[
			"a redirect",
			{ segments: [], redirect: "/login?next=%2F", reload: true },
			{ segments: [], redirect: "/login?next=%2F", reload: true },
		],
		[
			"a fetcher's action data",
			{ segments: [], actionData: { added: 2, tags: ["a"], none: null }, revalidate: true },
			{ segments: [], actionData: { added: 2, tags: ["a"], none: null }, revalidate: true },
		],
		// Why no key: the browser then reads `undefined`, as it does from Flight.
		["an action with no data", { segments: [], actionData: undefined }, { segments: [] }],
		[
			"an action whose data is null",
			{ segments: [], actionData: null },
			{ segments: [], actionData: null },
		],
	])("sends %s as JSON, with no Flight encode", async (_name, payload, body) => {
		const { calls, flight } = flightSpy();
		const response = payloadResponse(payload, {
			request: requestWith(),
			flight,
			build: "/assets/ebi/x/",
		});

		expect(response.headers.get("content-type")).toBe("application/vnd.ebi+json;charset=utf-8");
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(response.headers.get("vary")).toBe("Accept, x-ebi-build");
		await expect(response.json()).resolves.toStrictEqual(body);
		expect(calls).toStrictEqual([]);
	});

	it.each<[string, NavPayload]>([
		["a segment", { segments: [{ id: "home", key: "home@/", element: "page" }] }],
		["a `Date` in the action data", { segments: [], actionData: { at: new Date(0) } }],
		["`undefined` inside the action data", { segments: [], actionData: { error: undefined } }],
		["a `Map` as the action data", { segments: [], actionData: new Map([["a", 1]]) }],
		// Flight sends one object, and JSON text would give the browser two.
		["one object in two places", { segments: [], actionData: { rows: [row], selected: row } }],
	])("sends an answer with %s as Flight", async (_name, payload) => {
		const { calls, flight } = flightSpy();
		const response = payloadResponse(payload, {
			request: requestWith(),
			flight,
			build: "/assets/ebi/x/",
		});

		expect(response.headers.get("content-type")).toBe("text/x-component;charset=utf-8");
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		await expect(response.text()).resolves.toBe("F");
		expect(calls).toStrictEqual([payload]);
	});

	// A tab that loaded before a deploy reads only Flight.
	it.each([
		["no `accept`", null],
		["`*/*`", "*/*"],
		["only the Flight type", "text/x-component"],
	])("sends a redirect as Flight to a request with %s", (_name, accept) => {
		const { calls, flight } = flightSpy();
		const payload = { segments: [], redirect: "/login" };
		const response = payloadResponse(payload, {
			request: requestWith(accept),
			flight,
			build: "/assets/ebi/x/",
		});

		expect(response.headers.get("content-type")).toBe("text/x-component;charset=utf-8");
		// A cache must not give this answer to a request that gets JSON text.
		expect(response.headers.get("vary")).toBe("Accept, x-ebi-build");
		expect(calls).toStrictEqual([payload]);
	});
});
