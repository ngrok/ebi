"use client";
import { Suspense, use, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import {
	useLocation,
	useNavigation,
	useParams,
	useSearchParams,
} from "../../../../dist/client/index.js";
// Why not the compat module: its own code would join the shared chunk that the bench counts.
import { Navigate, useFetcher } from "../../../../dist/client/router.js";

/**
 * The gate that a check holds for one island, if any. Why: a held island suspends, so its Suspense
 * boundary stays dehydrated while the check navigates. The server has no gates.
 */
function gate(name: string): Promise<unknown> | undefined {
	const gates: unknown =
		typeof window === "undefined" ? undefined : Reflect.get(window, "ebiGates");
	const held: unknown =
		typeof gates === "object" && gates != null ? Reflect.get(gates, name) : undefined;
	return held instanceof Promise ? held : undefined;
}

export function hold(name: string): void {
	const held = gate(name);
	if (held != null) {
		// Why: a check waits for this mark to know that a render reached the held read.
		Reflect.set(globalThis, `ebiRead:${name}`, true);
		use(held);
	}
}

/** True after the island hydrates. Why: a check must not pass on server HTML that never hydrated. */
function useHydrated(): boolean {
	const [hydrated, setHydrated] = useState(false);
	useEffect(() => {
		setHydrated(true);
	}, []);
	return hydrated;
}

/** An uncontrolled input that reads nothing from the router. */
export function PlainNote(): ReactNode {
	hold("plain");
	const hydrated = useHydrated();
	return (
		<label>
			Note <input id="note" name="note" data-hydrated={hydrated || undefined} />
		</label>
	);
}

/** An uncontrolled input that reads the location. */
export function UrlNote(): ReactNode {
	const { pathname } = useLocation();
	hold("url");
	const hydrated = useHydrated();
	return (
		<label>
			Note for {pathname}{" "}
			<input id="url-note" name="url-note" data-hydrated={hydrated || undefined} />
		</label>
	);
}

function ClientNote(): ReactNode {
	hold("client");
	const hydrated = useHydrated();
	return (
		<label>
			Client note <input id="client-note" data-hydrated={hydrated || undefined} />
		</label>
	);
}

/** A Suspense boundary that a client component owns, not the server layout. */
export function ClientBoundary(): ReactNode {
	return (
		<Suspense fallback={null}>
			<ClientNote />
		</Suspense>
	);
}

/** Shows the location, and changes the search params in place, as React Router allows. */
export function Controls(): ReactNode {
	const { pathname, search } = useLocation();
	const [params, setParams] = useSearchParams();
	return (
		<p>
			<output id="current" data-path={pathname + search}>
				{pathname + search}
			</output>{" "}
			<button
				id="mutate"
				type="button"
				onClick={() => {
					params.set("tab", "new");
					setParams(params);
				}}
			>
				Tab
			</button>
		</p>
	);
}

/** An uncontrolled input that reads a search param. */
export function QueryNote(): ReactNode {
	const [params] = useSearchParams();
	hold("query");
	const hydrated = useHydrated();
	return (
		<label>
			Tab <span id="tab">{params.get("tab")}</span>{" "}
			<input id="query-note" data-hydrated={hydrated || undefined} />
		</label>
	);
}

/** An uncontrolled input in a fetcher's form. */
export function FormNote(): ReactNode {
	const { Form } = useFetcher();
	hold("form");
	const hydrated = useHydrated();
	return (
		<Form>
			<input id="fetcher-note" name="draft" data-hydrated={hydrated || undefined} />
		</Form>
	);
}

/** A route guard: on `/held/one`, it sends the visitor to `/held/three`. Only a check arms it. */
export function Guard(): ReactNode {
	const { pathname } = useLocation();
	const armed = gate("guard") != null;
	hold("guard");
	const hydrated = useHydrated();
	return (
		<>
			<input id="guard-note" data-hydrated={hydrated || undefined} />
			{armed && pathname === "/held/one" ? <Navigate to="/held/three" replace /> : null}
		</>
	);
}

/** An island that, on page one, also waits for data that a check holds. */
export function DataNote(): ReactNode {
	const { page } = useParams<"/held/:page">();
	hold("data");
	if (page === "one") {
		hold("data-one");
	}
	const [clicks, setClicks] = useState(0);
	const hydrated = useHydrated();
	return (
		<p>
			<button
				id="activate"
				data-hydrated={hydrated || undefined}
				type="button"
				onClick={() => {
					setClicks(clicks + 1);
				}}
			>
				Activate on {page}
			</button>{" "}
			<output id="clicks">{clicks}</output>
		</p>
	);
}

function NavNote(): ReactNode {
	hold("nav");
	const hydrated = useHydrated();
	return (
		<label>
			Navigation note <input id="nav-note" data-hydrated={hydrated || undefined} />
		</label>
	);
}

/**
 * A client component that shows the navigation state and renders a Suspense boundary of its own. An
 * urgent update to it renders an island that has not hydrated again in the browser, as React does.
 */
export function NavBoundary(): ReactNode {
	const { state } = useNavigation();
	return (
		<div>
			<output id="navigation">{state}</output>
			<Suspense fallback={null}>
				<NavNote />
			</Suspense>
		</div>
	);
}

/** Page one's data for the panel. A check can hold it. */
function PanelData(): ReactNode {
	hold("panel-one");
	return null;
}

function PanelBody(): ReactNode {
	const { pathname } = useLocation();
	return (
		<>
			<output id="panel">{pathname}</output>
			{pathname === "/held/one" ? <PanelData /> : null}
		</>
	);
}

/** A panel that the visitor opens after the page loads. It reads the location, so it has no server HTML. */
export function Panel(): ReactNode {
	const [open, setOpen] = useState(false);
	return (
		<div>
			<button
				id="open-panel"
				type="button"
				onClick={() => {
					setOpen(true);
				}}
			>
				Open panel
			</button>
			{open ? (
				<Suspense fallback={<p id="panel-wait">Wait</p>}>
					<PanelBody />
				</Suspense>
			) : null}
		</div>
	);
}

function NavigationState(): ReactNode {
	return <output id="sibling-navigation">{useNavigation().state}</output>;
}

function SiblingNote(): ReactNode {
	hold("sibling");
	const hydrated = useHydrated();
	return (
		<label>
			Sibling note <input id="sibling-note" data-hydrated={hydrated || undefined} />
		</label>
	);
}

/** The way out of `NavBoundary`'s case: the navigation state is in a sibling of the island. */
export function NavSibling(): ReactNode {
	return (
		<div>
			<NavigationState />
			<Suspense fallback={null}>
				<SiblingNote />
			</Suspense>
		</div>
	);
}

function NestedInner({ path }: { path: string }): ReactNode {
	hold("nested-inner");
	const hydrated = useHydrated();
	return (
		<label>
			Nested note for {path} <input id="nested-note" data-hydrated={hydrated || undefined} />
		</label>
	);
}

/** An island that reads the location and passes it to an island inside it. */
export function NestedNote(): ReactNode {
	const { pathname } = useLocation();
	hold("nested-outer");
	const hydrated = useHydrated();
	return (
		<div>
			<output id="nested-path" data-hydrated={hydrated || undefined}>
				{pathname}
			</output>
			<Suspense fallback={<p id="nested-wait">Wait</p>}>
				<NestedInner path={pathname} />
			</Suspense>
		</div>
	);
}

function SaveNote(): ReactNode {
	hold("save");
	return <span id="save-note">Saved notes</span>;
}

/**
 * A form whose button is off while a submit or a navigation is in flight. It also renders an island
 * of its own, so the submitting state must not wait for that island to hydrate.
 */
export function SaveForm(): ReactNode {
	const { state } = useNavigation();
	return (
		<form method="post">
			<button id="save" type="submit" disabled={state !== "idle"}>
				Save
			</button>{" "}
			<output id="save-state">{state}</output>
			<Suspense fallback={null}>
				<SaveNote />
			</Suspense>
		</form>
	);
}

/** A route guard that arms itself after it mounts, then sends page one to `/held/three`. */
export function ArmedGuard(): ReactNode {
	const { pathname } = useLocation();
	const held = gate("armed-guard") != null;
	hold("armed-guard");
	const [armed, setArmed] = useState(false);
	useEffect(() => {
		setArmed(true);
	}, []);
	return held && armed && pathname === "/held/one" ? <Navigate to="/held/three" replace /> : null;
}

/** A page part that submits its form as soon as it mounts, as an autosave does. */
export function AutoSave(): ReactNode {
	const form = useRef<HTMLFormElement>(null);
	useLayoutEffect(() => {
		form.current?.requestSubmit();
	}, []);
	return <form ref={form} method="post" action="/held/one" />;
}

/**
 * A page part that reads its data only once the navigation is idle (#98). The check holds its data,
 * so a render with `idle` after the old page is gone shows the layout's fallback.
 */
export function IdleWait(): ReactNode {
	const { state } = useNavigation();
	if (state === "loading") {
		return <p id="idle-placeholder">Placeholder</p>;
	}
	hold("idle-data");
	return <p id="idle-ready">Ready</p>;
}
