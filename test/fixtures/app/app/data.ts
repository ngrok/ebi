export type Endpoint = { id: string; url: string; region: string };

const regions = ["us", "eu", "ap"];
export const endpoints: Endpoint[] = Array.from({ length: 20 }, (_, index) => ({
	id: `ep_${String(index).padStart(4, "0")}`,
	url: `https://app-${index}.ngrok.app`,
	region: regions[index % regions.length] ?? "us",
}));

/**
 * The key of a `wait` that a caller can put on `globalThis` in place of the clock. Why:
 * `test/count-requests.ts` counts instructions, and a timer that fires by the clock made each count
 * differ by when it fired. Its `wait` counts turns of the event loop.
 */
export const WAIT_KEY = Symbol.for("ebi.fixture.wait");

async function wait(ms: number): Promise<void> {
	const injected = (globalThis as { [WAIT_KEY]?: (ms: number) => Promise<void> })[WAIT_KEY];
	if (injected != null) {
		await injected(ms);
		return;
	}
	await new Promise((resolve) => {
		setTimeout(resolve, ms);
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
