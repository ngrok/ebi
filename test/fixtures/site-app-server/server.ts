// The app server of the site fixture, with a strict CSP, as ngrok's sites run. A rendered or PPR
// document gets a nonce for each request, and a static page gets the hashes of its inline scripts.
import { createServer, defaultPlugins } from "@ngrok/app-server";

export default createServer({
	plugins: defaultPlugins({
		contentSecurityPolicy: {
			policy: ({ scriptSrc }) => `script-src ${scriptSrc}; object-src 'none'; base-uri 'none'`,
		},
	}),
});
