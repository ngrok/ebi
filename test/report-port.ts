// Preloaded into `app-server start` by `startDev`: sends the port of the first server that listens
// to the parent process. Why: the server binds port 0, so no other process can take its port first.
import { tracingChannel } from "node:diagnostics_channel";
import type { AddressInfo, Server } from "node:net";

let sent = false;
tracingChannel<{ server: Server }>("net.server.listen").subscribe({
	start() {},
	end() {},
	asyncStart() {},
	error() {},
	asyncEnd({ server }) {
		if (!sent) {
			sent = true;
			process.send?.({ port: (server.address() as AddressInfo).port });
		}
	},
});
