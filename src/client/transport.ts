import type { NavPayload } from "../core/routes.js";
import { FLIGHT_TYPE, JSON_TYPE } from "../core/transport.js";

/**
 * Reads the answer to a navigation or a submit by its `content-type`: JSON text, or Flight, which
 * `flight` decodes. `undefined` when the type is neither, such as the HTML of a login page or an
 * action's own JSON `Response`. `null` for a payload that is not `own`: another build wrote it, so
 * its elements, redirect, and data are not for this router.
 */
export function readPayload(
	response: Response,
	flight: (response: Promise<Response>) => Promise<NavPayload>,
	own = true,
): Promise<NavPayload> | null | undefined {
	const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
	if (type !== JSON_TYPE && type !== FLIGHT_TYPE) {
		return undefined;
	}
	if (!own) {
		return null;
	}
	if (type === FLIGHT_TYPE) {
		return flight(Promise.resolve(response));
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server wrote this JSON from a `NavPayload`.
	return response.json() as Promise<NavPayload>;
}
