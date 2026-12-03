// The app server of the site fixture, with a strict CSP, as ngrok's sites run. A rendered or PPR
// document gets a nonce for each request, and a static page gets the hashes of its inline scripts.
import { createServer, defaultPlugins } from "@ngrok/app-server";
import type { Plugin } from "@ngrok/app-server";

/**
 * Auth as ngrok's dashboard does it, for a visitor whose session ended: a document gets a redirect to
 * the login page on another origin, and a navigation payload or an action from the router gets a 401.
 */
const auth: Plugin = {
	name: "fixture-auth",
	middleware: async (context, next) => {
		const request = context.req.raw;
		if (request.headers.get("cookie")?.includes("session=ended") !== true) {
			await next();
			return undefined;
		}
		if (request.headers.get("sec-fetch-dest") === "document") {
			return Response.redirect("https://login.example.test/", 302);
		}
		if (new URL(request.url).pathname === "/_ebi/rsc" || request.method === "POST") {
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
