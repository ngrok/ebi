// React Router's `redirect` helpers. Why a module of their own: they need no router, so a test
// calls them with values.
import { RELOAD_DOCUMENT_HEADER } from "../core/routes.js";

/**
 * A redirect response, as React Router's `redirect` makes it. It keeps the headers of `init`, such
 * as the `Set-Cookie` of a login or a logout.
 *
 * @example
 * return redirect("/account", { headers: { "Set-Cookie": await commitSession(session) } });
 */
export function redirect(to: string, init: number | ResponseInit = 302): Response {
	const responseInit = typeof init === "number" ? { status: init } : init;
	const headers = new Headers(responseInit.headers);
	headers.set("location", to);
	// Why each field by name: a `Response` can be the init, and a spread drops its getters.
	return new Response(null, {
		status: responseInit.status ?? 302,
		...(responseInit.statusText != null && { statusText: responseInit.statusText }),
		headers,
	});
}

/**
 * A redirect that the client follows with a document load, not a client navigation.
 *
 * @example
 * return redirectDocument("/login", { headers: { "Set-Cookie": await destroySession(session) } });
 */
export function redirectDocument(to: string, init: number | ResponseInit = 302): Response {
	const response = redirect(to, init);
	response.headers.set(RELOAD_DOCUMENT_HEADER, "true");
	return response;
}
