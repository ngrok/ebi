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

/**
 * The header of a navigation request that names the tab's build: its segment directory. A server of
 * another build, such as after a deploy, or of another app on the same origin, answers 409 with no
 * payload, and the router loads the document. Why: the tab's route table and chunks are not that
 * server's, so its payload would render wrong.
 */
export const BUILD_HEADER = "x-ebi-build";
