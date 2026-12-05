import type { NavPayload } from "../core/routes.js";
import { FLIGHT_TYPE, JSON_TYPE } from "../core/transport.js";
import { isJson } from "./json.js";

// Why `no-store` on each payload: it holds what the server rendered for one visitor, and the router
// keeps its own cache in memory. A prerendered segment is a file under the assets directory instead.
function payloadHeaders(type: string): Record<string, string> {
	return { "content-type": `${type};charset=utf-8`, "cache-control": "private, no-store" };
}

/**
 * The response for the answer to a navigation or a submit. An answer with no segment whose values
 * JSON holds is JSON text: a redirect, or the data of a fetcher's action. Each other answer is
 * Flight, which `flight` encodes, because a segment holds a React element.
 *
 * Why JSON first: the request of a resource's redirect takes 47 µs of CPU with a JSON answer and
 * 66 µs with a Flight one, and the browser reads it with no Flight decode.
 *
 * @example
 * payloadResponse({ segments: [], redirect: "/login" }, flight).headers.get("content-type");
 * // => "application/vnd.ebi+json;charset=utf-8"
 */
export function payloadResponse(
	payload: NavPayload,
	flight: (payload: NavPayload) => ReadableStream<Uint8Array>,
): Response {
	// Why only `actionData`: the other fields of an answer with no segment are strings and booleans.
	// Why `undefined` passes: JSON drops the key, and the browser then reads `undefined`.
	const plain =
		payload.segments.length === 0 && (payload.actionData == null || isJson(payload.actionData));
	return plain
		? Response.json(payload, { headers: payloadHeaders(JSON_TYPE) })
		: new Response(flight(payload), { headers: payloadHeaders(FLIGHT_TYPE) });
}
