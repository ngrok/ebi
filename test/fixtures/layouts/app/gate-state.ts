/**
 * Answers with what the session gate and the queries under it wrote to the server's globals. Why a
 * route: a check reads the server's state as it reads the errors of `/handled`.
 */
export function loader(): Response {
	return Response.json({
		gateLoads: Number(Reflect.get(globalThis, "gateLoads") ?? 0),
		heldQuery: Reflect.get(globalThis, "heldQuery") ?? null,
		heldRuns: Number(Reflect.get(globalThis, "heldRuns") ?? 0),
	});
}
