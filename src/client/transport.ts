import type { NavPayload } from "../core/routes.js";
import { FLIGHT_TYPE, JSON_TYPE } from "../core/transport.js";

/**
 * Reads the answer to a navigation or a submit by its `content-type`: JSON text, or Flight, which
 * `flight` decodes. `undefined` when the type is neither, such as the HTML of a login page or an
 * action's own JSON `Response`.
 */
export function readPayload(
	response: Response,
	flight: (response: Promise<Response>) => Promise<NavPayload>,
): Promise<NavPayload> | undefined {
	const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
	if (type === JSON_TYPE) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server wrote this JSON from a `NavPayload`.
		return response.json() as Promise<NavPayload>;
	}
	return type === FLIGHT_TYPE ? flight(Promise.resolve(response)) : undefined;
}
