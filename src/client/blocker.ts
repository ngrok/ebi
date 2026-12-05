// `useBlocker`, as in React Router. Why a module of its own: the router calls its guard only when an
// app uses a blocker, so an app with none ships none of this code.
import { useEffect, useInsertionEffect, useRef, useState } from "react";

import { blockerHost } from "./router.js";
import type { Location } from "./router.js";

/**
 * The kind of a navigation, as React Router's `Action`. Why an ambient enum: React Router's own
 * predicate type then fits ebi's, and ebi ships no code for it.
 */
export declare enum Action {
	Pop = "POP",
	Push = "PUSH",
	Replace = "REPLACE",
}

/** A location as a blocker sees it. Why `mask`: React Router's type has it. ebi never sets it. */
export type BlockerLocation = Location & {
	mask?: { pathname: string; search: string; hash: string };
};

/** What a blocker sees of a navigation, as in React Router. */
export type BlockerFunction = (args: {
	currentLocation: BlockerLocation;
	nextLocation: BlockerLocation;
	historyAction: Action;
}) => boolean;

/**
 * A blocker's state, as in React Router. Why `proceeding` in the type: code from React Router checks
 * for it. ebi never sets it: `proceed` goes from `blocked` straight to `unblocked`.
 */
export type Blocker =
	| { state: "unblocked"; proceed: undefined; reset: undefined; location: undefined }
	| { state: "blocked"; proceed: () => void; reset: () => void; location: BlockerLocation }
	| { state: "proceeding"; proceed: undefined; reset: undefined; location: BlockerLocation };

const UNBLOCKED: Blocker = {
	state: "unblocked",
	proceed: undefined,
	reset: undefined,
	location: undefined,
};

type BlockerEntry = {
	shouldBlock: BlockerFunction;
	block: (location: BlockerLocation, proceed: () => void) => void;
	clear: () => void;
};
/** The mounted blockers, in mount order. Only the last one blocks, as in React Router. */
const blockers: BlockerEntry[] = [];
/**
 * The navigation that a blocker stopped, and the page id of the entry it stopped it on. Why an object:
 * `proceed` and `reset` act only while it is this one, so a saved callback of an older attempt does
 * nothing. `drop` runs when the attempt ends with no `proceed`, so a submit's caller stops waiting.
 */
let attempt: { owner: BlockerEntry; from: number; drop: (() => void) | undefined } | null = null;
/**
 * The guard takes history back to the entry on screen. Each popstate until then, such as a second
 * back from the visitor, goes there again. Why by key: each traversal goes to that one entry, so
 * traversals that the browser queued cannot add up.
 */
let restoring = false;
/** The key of a back or forward that `proceed` asks for before history is back on screen. */
let replay: string | null = null;
/** The key of the back or forward that `proceed` started. Only a popstate to it passes unasked. */
let allowed: string | null = null;

function toLocation(url: URL): BlockerLocation {
	return {
		pathname: url.pathname,
		search: url.search,
		hash: url.hash,
		state: null,
		key: url.pathname + url.search,
	};
}

/** The key of the current history entry. Why the check: a browser with no Navigation API. */
function currentKey(): string | undefined {
	return "navigation" in globalThis ? globalThis.navigation.currentEntry?.key : undefined;
}

/** Goes to the entry with `key`. Why the catches: an entry that a new push dropped is gone. */
function traverse(key: string): void {
	const result = globalThis.navigation.traverseTo(key);
	result.committed?.catch(ignore);
	result.finished?.catch(ignore);
}

function ignore(): void {
	// Why: the visitor stays where they are.
}

/** Ends the attempt, and the blocked state of the blocker that shows it. */
function endAttempt(): void {
	attempt?.owner.clear();
	attempt?.drop?.();
	attempt = null;
}

/**
 * Asks the last blocker about a navigation to `href`. When it blocks it, the pending navigation ends,
 * history goes back to the entry on screen, and the blocker gets the way to go on.
 */
function blockNavigation(
	href: string,
	action: "PUSH" | "REPLACE" | "POP",
	{ go, drop }: { go: () => void; drop?: () => void },
): boolean {
	const blocker = blockers.at(-1);
	const nextLocation = toLocation(new URL(href, location.href));
	const shown = blockerHost.shown();
	const blocked =
		blocker?.shouldBlock({
			currentLocation: toLocation(new URL(shown.href || location.href)),
			nextLocation,
			// oxlint-disable-next-line typescript/no-unsafe-enum-assignment, typescript/no-unsafe-type-assertion -- each `Action` member's value is its name in capitals.
			historyAction: action as Action,
		}) === true;
	if (blocked) {
		endAttempt();
		blockerHost.cancel();
		const key = currentKey();
		if (key != null && key !== shown.key) {
			restoring = true;
			traverse(shown.key);
		}
		attempt = { owner: blocker, from: shown.entry, drop };
		blocker.block(nextLocation, go);
	}
	return blocked;
}

/**
 * Asks the blocker about a back or forward to another page. When it blocks it, the guard goes back to
 * the entry on screen with no request, and `proceed` goes to the entry again. Why only with the
 * Navigation API: the guard needs the key of each entry.
 */
function blockPop(state: unknown): boolean {
	const key = currentKey();
	if (key == null) {
		return false;
	}
	const shown = blockerHost.shown();
	if (restoring) {
		if (key !== shown.key) {
			traverse(shown.key);
			return true;
		}
		restoring = false;
		// Why: a replace that did not commit wrote its URL into this entry, so the address must show
		// the page on screen again.
		if (location.href !== shown.href) {
			history.replaceState({ ebi: shown.entry, idx: shown.index }, "", shown.href);
		}
		allowed = replay;
		replay = null;
		if (allowed != null) {
			traverse(allowed);
		}
		return true;
	}
	const permit = allowed;
	allowed = null;
	const entry = blockerHost.entryOf(state);
	// Why: a fragment entry has no state until the router gives it one, and it shows the same page.
	if (entry == null || entry === shown.entry || key === permit) {
		return false;
	}
	return blockNavigation(location.href, "POP", {
		go: () => {
			if (restoring) {
				replay = key;
			} else {
				allowed = key;
				traverse(key);
			}
		},
	});
}

/**
 * Whether a blocker can stop a navigation to `href`: one that the router renders. Why: a document
 * load and a fragment of the page on screen do not leave the page through the router.
 */
function leaves(href: string): boolean {
	const target = new URL(href, location.href);
	const path = target.pathname + target.search;
	if (target.origin !== location.origin || !target.protocol.startsWith("http")) {
		return false;
	}
	if (path === location.pathname + location.search && target.hash !== "") {
		return false;
	}
	return blockerHost.renders(path);
}

const guard = {
	push: (
		href: string,
		action: "PUSH" | "REPLACE",
		run: { go: () => void; drop?: () => void },
	): boolean => leaves(href) && blockNavigation(href, action, run),
	pop: blockPop,
	/**
	 * Why the page id: each commit of another page, also a replace or a push of the same URL, has a new
	 * one, while a fragment keeps it. A prompt that a child's layout effect opens for the page just
	 * committed stays.
	 */
	commit: (): void => {
		if (attempt != null && attempt.from !== blockerHost.shown().entry) {
			endAttempt();
		}
	},
	reset: (): void => {
		restoring = false;
		replay = null;
		allowed = null;
		endAttempt();
	},
};

/**
 * Blocks a navigation away from the page, such as with an unsaved form, as React Router's
 * `useBlocker` does: a link, `navigate()`, a form submit, and back or forward. The page shows its
 * own prompt, then calls `proceed` or `reset`. A navigation that a blocker stops makes no request.
 * With more than one mounted, only the last one blocks.
 *
 * @example
 * const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
 */
export function useBlocker(shouldBlock: boolean | BlockerFunction = false): Blocker {
	const [blocker, setBlocker] = useState<Blocker>(UNBLOCKED);
	const latest = useRef(shouldBlock);
	// Why an insertion effect: it runs before each layout effect, so a navigation that a child starts
	// in its layout effect meets the predicate of this render.
	useInsertionEffect(() => {
		latest.current = shouldBlock;
	});
	useEffect(() => {
		blockerHost.install(guard);
		const entry: BlockerEntry = {
			shouldBlock: (args) => {
				const value = latest.current;
				return typeof value === "function" ? value(args) : value;
			},
			block: (next, proceed) => {
				const mine = attempt;
				/** Ends this attempt. Returns false when another one replaced it. */
				const end = (): boolean => {
					if (attempt !== mine) {
						return false;
					}
					endAttempt();
					return true;
				};
				setBlocker({
					state: "blocked",
					location: next,
					proceed: () => {
						// Why: the navigation goes on, so the submit's caller waits for it.
						if (mine != null) {
							mine.drop = undefined;
						}
						if (end()) {
							proceed();
						}
					},
					reset: () => {
						end();
					},
				});
			},
			clear: () => {
				setBlocker(UNBLOCKED);
			},
		};
		if (import.meta.env.DEV && blockers.length > 0) {
			// oxlint-disable-next-line no-console -- React Router warns here too; a second blocker does nothing.
			console.warn("ebi: more than one useBlocker is mounted. Only the last one blocks.");
		}
		blockers.push(entry);
		return () => {
			blockers.splice(blockers.indexOf(entry), 1);
			if (attempt?.owner === entry) {
				attempt.drop?.();
				attempt = null;
			}
		};
	}, []);
	return blocker;
}
