"use client";
import { useEffect, useState, type ReactNode } from "react";

import { useNavigate, useRevalidator } from "../../../../dist/client/index.js";
import { useFetcher, useSubmit } from "../../../../dist/compat/react-router.js";

/** Reloads the page once when it mounts, as a component that refreshes its data on mount. */
function MountRefresh(): ReactNode {
	const { revalidate } = useRevalidator();
	useEffect(() => {
		void revalidate();
	}, [revalidate]);
	return <p id="tally-mounted">mounted</p>;
}

/** A fetcher that loads the server count from a resource route, and `useSubmit` in each form. */
function LoadAndSubmit(): ReactNode {
	const loader = useFetcher<{ count: number }>();
	const submit = useSubmit();
	const [note, setNote] = useState("");
	// Why: an effect that depends on `load` runs once, as login's SSO probe needs.
	const [loadRuns, setLoadRuns] = useState(0);
	const { load } = loader;
	useEffect(() => {
		setLoadRuns((runs) => runs + 1);
	}, [load]);
	const report = (error: unknown): void => {
		setNote(error instanceof Error ? (error.message.split(" ")[0] ?? "") : String(error));
	};
	return (
		<>
			<button
				type="button"
				id="tally-load"
				onClick={() => {
					void loader.load("/tally-bump");
				}}
			>
				Load the count
			</button>
			<button
				type="button"
				id="tally-load-missing"
				onClick={() => {
					void loader.load("/tally-bump?fail");
				}}
			>
				Load a missing count
			</button>
			<button
				type="button"
				id="tally-load-page"
				onClick={() => {
					loader.load("/tally").catch(report);
				}}
			>
				Load a page
			</button>
			<p id="tally-loaded">
				{loader.state} {loader.data?.count}
			</p>
			<p id="tally-load-runs">{loadRuns}</p>
			<button
				type="button"
				id="tally-submit"
				onClick={() => {
					void submit({}, { method: "post" }).then(() => {
						setNote("submitted");
					});
				}}
			>
				Add with useSubmit
			</button>
			<button
				type="button"
				id="tally-submit-get"
				onClick={() => {
					void submit({ q: "x" }, { action: "/tally" });
				}}
			>
				Search with useSubmit
			</button>
			<button
				type="button"
				id="tally-submit-resource"
				onClick={() => {
					void submit(null, { method: "post", action: "/tally-bump" });
				}}
			>
				Bump with useSubmit
			</button>
			<button
				type="button"
				id="tally-submit-json"
				onClick={() => {
					void submit({ add: 2 }, { method: "post", encType: "application/json" }).then(() => {
						setNote("json");
					});
				}}
			>
				Add two with JSON
			</button>
			<button
				type="button"
				id="tally-submit-json-resource"
				onClick={() => {
					submit({}, { method: "post", action: "/tally-bump", encType: "application/json" }).catch(
						report,
					);
				}}
			>
				Send JSON to a resource route
			</button>
			<p id="tally-note">{note}</p>
		</>
	);
}

/** A fetcher that adds one, and a retry button, as login's email check polls. */
export function TallyTools(): ReactNode {
	const fetcher = useFetcher<{ added?: number; error?: string }>();
	const revalidator = useRevalidator();
	const navigate = useNavigate();
	const [mounted, setMounted] = useState(false);
	return (
		<>
			<button
				type="button"
				id="tally-mount"
				onClick={() => {
					setMounted(true);
				}}
			>
				Mount a refresh
			</button>
			{mounted ? <MountRefresh /> : null}
			<LoadAndSubmit />
			<button
				type="button"
				id="tally-fetch"
				onClick={() => {
					fetcher.submit({}, { action: "/tally" });
				}}
			>
				Add with a fetcher
			</button>
			<button
				type="button"
				id="tally-fetch-raw"
				onClick={() => {
					fetcher.submit({ raw: "1" }, { action: "/tally" });
				}}
			>
				Add with a bare answer
			</button>
			<button
				type="button"
				id="tally-fetch-fail"
				onClick={() => {
					fetcher.submit({ fail: "1" }, { action: "/tally" });
				}}
			>
				Fail with a fetcher
			</button>
			<p id="tally-fetcher-error">{fetcher.data?.error}</p>
			<button
				type="button"
				id="tally-fetch-done"
				onClick={() => {
					fetcher.submit({ done: "1" }, { action: "/tally" });
				}}
			>
				Add, then go to a fragment
			</button>
			<button
				type="button"
				id="tally-fragment"
				onClick={() => {
					navigate("#review");
				}}
			>
				Review
			</button>
			<p id="tally-fetcher">
				{fetcher.state} {fetcher.data?.added}
			</p>
			<button
				type="button"
				id="tally-revalidate"
				onClick={() => {
					void revalidator.revalidate();
				}}
			>
				Reload
			</button>
			<p id="tally-revalidator">{revalidator.state}</p>
		</>
	);
}
