// The boot probe (ssr environment only). While the server renders a page, it records what only React
// can do in the browser, so a page that needs none of it ships no React.
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * When the browser boots React for a page:
 * - `0` never: the page has no event handler and no effect.
 * - `1` on wake: only framework effects run, such as TanStack Query's refetch on focus. React boots
 *   on the same events that would make them do work.
 * - `2` at idle: a component reads an external store with `useSyncExternalStore`. Why boot: the
 *   browser's snapshot can differ from the server's, such as a theme in `localStorage` against a
 *   cookie. Why not at load: the server's text is right until then for most visitors.
 * - `3` at load: an event handler, a callback ref, a function `action`, or an app effect.
 */
export type BootMode = 0 | 1 | 2 | 3;

const store = new AsyncLocalStorage<{ mode: BootMode }>();

/** Runs a render and records its boot mode in `state`. */
export function probeRender<T>(state: { mode: BootMode }, render: () => T): T {
	return store.run(state, render);
}

/** Raises the boot mode of the current render. */
export function markBoot(mode: BootMode): void {
	const state = store.getStore();
	if (state != null && state.mode < mode) {
		state.mode = mode;
	}
}

/**
 * Checks the props of a host element. Why only functions: a string prop is HTML, which works with no
 * JavaScript; a function prop is an event handler, a callback ref, or a form action.
 */
export function probeProps(props: Record<string, unknown> | null | undefined): void {
	if (props == null) {
		return;
	}
	const state = store.getStore();
	if (state == null || state.mode === 3) {
		return;
	}
	for (const name in props) {
		if (typeof props[name] === "function") {
			state.mode = 3;
			return;
		}
	}
}

/** The marker at the end of a document that tells the browser runtime the page's boot mode. */
export function bootMarker(mode: BootMode): string {
	return `<meta name="ebi-boot" content="${mode}">`;
}
