"use client";
import { Suspense, use, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { useLocation, useParams, useSearchParams } from "../../../../dist/client/index.js";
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

function hold(name: string): void {
	const held = gate(name);
	if (held != null) {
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
			<output id="current">{pathname + search}</output>{" "}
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
	return (
		<p>
			<button
				id="activate"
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
