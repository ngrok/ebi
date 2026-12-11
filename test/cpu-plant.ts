// TEMPORARY experiment: a planted CPU cost for each request, for the CPU gate's control.
import { subscribe } from "node:diagnostics_channel";

const work = Number(process.env.EBI_CPU_PLANT ?? 30);
const payload = { id: "ep_1", url: "https://example.ngrok.app", tags: ["a", "b", "c"], n: 42 };
let sink = 0;
subscribe("http.server.request.start", () => {
	for (let i = 0; i < work; i += 1) {
		sink += JSON.stringify({ ...payload, i }).length;
	}
	if (sink < 0) process.stdout.write("");
});
