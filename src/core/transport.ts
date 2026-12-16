// The formats of the answer to a navigation or a submit. Why here: the server and the browser name a
// format only through this file and their own `transport` module, so a format can change in one place.

/** The `content-type` of an answer that React decodes: it can hold elements and client references. */
export const FLIGHT_TYPE = "text/x-component";

/**
 * The `content-type` of an answer that is JSON text. Why not `application/json`: an action or app
 * middleware can answer with its own JSON `Response`, and the router must not read that as a payload.
 */
export const JSON_TYPE = "application/vnd.ebi+json";

/**
 * The `accept` header of each navigation and submit request. The server sends JSON text only to a
 * request that names `JSON_TYPE` here, so a tab from before a deploy still gets Flight.
 */
export const PAYLOAD_ACCEPT = `${JSON_TYPE}, ${FLIGHT_TYPE}`;
