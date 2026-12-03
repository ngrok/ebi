// The app server of the site fixture, with a strict CSP, as ngrok's sites run. A rendered or PPR
// document gets a nonce for each request, and a static page gets the hashes of its inline scripts.
import { createServer, defaultPlugins } from "@ngrok/app-server";
import type { Plugin } from "@ngrok/app-server";

/**
 * Auth as ngrok's dashboard does it, for a visitor whose session ended: a document gets a redirect to
 * the login page on another origin, and a navigation payload, a page fetch, or an action gets a 401.
 * With `session=moved`, each request gets the redirect.
 */
const auth: Plugin = {
	name: "fixture-auth",
	middleware: async (context, next) => {
		const request = context.req.raw;
		const session = /(?:^|; )session=(?<value>[^;]+)/u.exec(request.headers.get("cookie") ?? "")
			?.groups?.value;
		if (session !== "ended" && session !== "moved") {
			await next();
			return undefined;
		}
		// Why `moved`: some auth middleware redirects each request, data requests included.
		if (session === "moved" || request.headers.get("sec-fetch-dest") === "document") {
			return Response.redirect("https://login.example.test/", 302);
		}
		// Why `x-ebi: document`: the runtime of a page with no React fetches the next page's HTML, which
		// is data to that page, as a payload is to the router.
		if (
			new URL(request.url).pathname === "/_ebi/rsc" ||
			request.headers.get("x-ebi") === "document" ||
			request.method === "POST"
		) {
			return new Response("Unauthorized", {
				status: 401,
				headers: { "cache-control": "no-store" },
			});
		}
		await next();
		return undefined;
	},
};

export default createServer({
	plugins: defaultPlugins({
		contentSecurityPolicy: {
			policy: ({ scriptSrc }) => `script-src ${scriptSrc}; object-src 'none'; base-uri 'none'`,
		},
		beforeStatic: [auth],
	}),
});
