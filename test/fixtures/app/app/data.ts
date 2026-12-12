export type Endpoint = { id: string; url: string; region: string };

const regions = ["us", "eu", "ap"];
export const endpoints: Endpoint[] = Array.from({ length: 20 }, (_, index) => ({
	id: `ep_${String(index).padStart(4, "0")}`,
	url: `https://app-${index}.ngrok.app`,
	region: regions[index % regions.length] ?? "us",
}));

/**
 * With `EBI_FIXTURE_NO_LATENCY`, the API answers in the next turn of the event loop, not after `ms`.
 * Why: `test/bench-cpu.ts` counts instructions, and a clock in the request path made each count
 * differ by when the timer fired. The query still settles after the page suspends.
 */
const noLatency = process.env.EBI_FIXTURE_NO_LATENCY === "1";

async function wait(ms: number): Promise<void> {
	await new Promise((resolve) => {
		if (noLatency) {
			setImmediate(resolve);
		} else {
			setTimeout(resolve, ms);
		}
	});
}

/** The data for an API path, after the latency of a real API, or `undefined` for an unknown path. */
export async function serve(pathname: string): Promise<unknown> {
	if (pathname === "/api/endpoints") {
		await wait(50);
		return endpoints;
	}
	if (pathname === "/api/slow") {
		await wait(300);
		return { message: "late data" };
	}
	const name = /^\/api\/who\/([^/]+)$/u.exec(pathname)?.[1];
	if (name != null) {
		await wait(50);
		return { name: decodeURIComponent(name) };
	}
	const id = /^\/api\/endpoints\/([^/]+)$/u.exec(pathname)?.[1];
	if (id != null) {
		await wait(30);
		return endpoints.find((endpoint) => endpoint.id === id);
	}
	return undefined;
}
