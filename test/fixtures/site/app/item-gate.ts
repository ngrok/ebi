// The gate of `/items/held`: its detail waits until a check requests `/items-release`.
let open = (): void => {};
let gate = new Promise<void>((resolve) => {
	open = resolve;
});

/** Resolves when a check opens the gate. */
export async function held(): Promise<void> {
	return gate;
}

/** Opens the gate, then closes it for the next check. */
export function loader(): Response {
	open();
	gate = new Promise<void>((resolve) => {
		open = resolve;
	});
	return new Response("released");
}
