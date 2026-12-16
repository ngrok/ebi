import { describe, expect, it } from "vitest";

import type { NavPayload } from "../core/routes.ts";
import { readPayload } from "./transport.ts";

const fromFlight: NavPayload = { segments: [], redirect: "/from-flight" };

async function flight(): Promise<NavPayload> {
	return fromFlight;
}

/** Why bytes: a string body gives a response with no type the type `text/plain`. */
function answer(type: string | null): Response {
	const body = new TextEncoder().encode('{"segments":[],"redirect":"/from-json"}');
	return new Response(body, { headers: type == null ? {} : { "content-type": type } });
}

describe("readPayload", () => {
	it("parses an answer of the JSON payload type", async () => {
		await expect(
			readPayload(answer("Application/Vnd.Ebi+JSON; charset=utf-8"), flight),
		).resolves.toStrictEqual({ segments: [], redirect: "/from-json" });
	});

	it("gives a Flight answer to the Flight decoder", async () => {
		await expect(readPayload(answer("text/x-component;charset=utf-8"), flight)).resolves.toBe(
			fromFlight,
		);
	});

	it.each([
		["JSON", "application/vnd.ebi+json"],
		["Flight", "text/x-component"],
	])("reads %s of another build as a payload not to read", (_name, type) => {
		expect(readPayload(answer(type), flight, false)).toBeNull();
	});

	it.each([
		["an action's own JSON `Response`", "application/json"],
		["the HTML of a login page", "text/html;charset=utf-8"],
		["an answer with no type", null],
	])("reads %s as no payload", (_name, type) => {
		const response = answer(type);

		expect(response.headers.get("content-type")).toBe(type);
		expect(readPayload(response, flight)).toBeUndefined();
	});
});
