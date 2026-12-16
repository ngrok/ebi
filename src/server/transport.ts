import type { NavPayload } from "../core/routes.js";
import { BUILD_HEADER, FLIGHT_TYPE, JSON_TYPE } from "../core/transport.js";
import { isJson } from "./json.js";

// Why `no-store` on each payload: it holds what the server rendered for one visitor, and the router
// keeps its own cache in memory. A prerendered segment is a file under the assets directory instead.
// Why `vary`: the request's `accept` picks the format. A loader can replace the cache policy, and a
// cache must then not give the JSON text to a client that reads only Flight.
// Why the build: the router decodes Flight only of its own build. Why `vary` on it: a cache that a
// loader allows must not give one build's answer to another.
function payloadHeaders(type: string, build: string): Record<string, string> {
	return {
		"content-type": `${type};charset=utf-8`,
		"cache-control": "private, no-store",
		vary: `Accept, ${BUILD_HEADER}`,
		[BUILD_HEADER]: build,
	};
}

/**
 * The response for the answer to a navigation or a submit. An answer with no segment whose values
 * JSON holds is JSON text: a redirect, or the data of a fetcher's action. Each other answer is
 * Flight, which `flight` encodes, because a segment holds a React element.
 *
 * Why only for a request that accepts the JSON type: a tab that loaded before a deploy reads only
 * Flight, and it must still follow a redirect and show its action data. Why `exact`: a form and a
 * fetcher that call one action must get the same data, and the form's answer is Flight.
 *
 * Why JSON first: the request of a resource's redirect takes 52 µs of CPU with a JSON answer and
 * 69 µs with a Flight one, and the browser reads it with no Flight decode.
 *
 * @example
 * const request = new Request("https://app.example/a/_ebi", { headers: { accept: PAYLOAD_ACCEPT } });
 * payloadResponse({ segments: [], redirect: "/login" }, { request, flight, build }).headers.get("content-type");
 * // => "application/vnd.ebi+json;charset=utf-8"
 */
export function payloadResponse(
	payload: NavPayload,
	{
		request,
		flight,
		build,
	}: {
		request: Request;
		flight: (payload: NavPayload) => ReadableStream<Uint8Array>;
		/** The build's segment directory, URI-encoded, as the router sends it. */
		build: string;
	},
): Response {
	// Why only `actionData`: the other fields of an answer with no segment are strings and booleans.
	// Why `undefined` passes: JSON drops the key, and the browser then reads `undefined`.
	const plain =
		payload.segments.length === 0 &&
		request.headers.get("accept")?.includes(JSON_TYPE) === true &&
		(payload.actionData == null || isJson(payload.actionData, { exact: true }));
	return plain
		? Response.json(payload, { headers: payloadHeaders(JSON_TYPE, build) })
		: new Response(flight(payload), { headers: payloadHeaders(FLIGHT_TYPE, build) });
}
