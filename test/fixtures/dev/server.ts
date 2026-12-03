// The app server of the dev fixture, with a strict CSP, as ngrok's sites run. In development, each
// document gets a nonce, so a script without it fails here as it fails in production.
import { createServer, defaultPlugins } from "@ngrok/app-server";

export default createServer({
	plugins: defaultPlugins({
		contentSecurityPolicy: {
			policy: ({ scriptSrc }) => `script-src ${scriptSrc}; object-src 'none'; base-uri 'none'`,
		},
	}),
});
