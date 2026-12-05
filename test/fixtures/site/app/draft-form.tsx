"use client";
// A form with unsaved text, as the dashboard's edit forms: it blocks each navigation away from it.
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { useBlocker, useNavigate } from "../../../../dist/client/index.js";
import { useFetcher, useSubmit } from "../../../../dist/compat/react-router.js";

function Guard({ dirty }: { dirty: boolean }): ReactNode {
	// Why: a test reads the page that the predicate saw, with its fragment.
	const from = useRef("");
	const kind = useRef("");
	const saved = useRef<(() => void) | undefined>(undefined);
	const blocker = useBlocker(({ currentLocation, historyAction }) => {
		from.current = currentLocation.pathname + currentLocation.hash;
		kind.current = historyAction;
		return dirty;
	});
	return blocker.state === "blocked" ? (
		<p id="blocked">
			<span id="action">{kind.current}</span> Leave <span id="from">{from.current}</span> for{" "}
			{blocker.location.pathname}?{" "}
			<button
				type="button"
				id="save-proceed"
				onClick={() => {
					saved.current = blocker.proceed;
				}}
			>
				Save
			</button>{" "}
			<button type="button" id="proceed" onClick={blocker.proceed}>
				Leave
			</button>{" "}
			<button type="button" id="reset" onClick={blocker.reset}>
				Stay
			</button>
		</p>
	) : (
		<p id="unblocked">
			Saved{" "}
			<button
				type="button"
				id="stale-proceed"
				onClick={() => {
					saved.current?.();
				}}
			>
				Proceed late
			</button>
		</p>
	);
}

export function DraftForm(): ReactNode {
	const [text, setText] = useState("");
	const [guarded, setGuarded] = useState(true);
	const navigate = useNavigate();
	const fetcher = useFetcher();
	const submit = useSubmit();
	const [note, setNote] = useState("");
	return (
		<>
			<input
				id="draft"
				value={text}
				onChange={(event) => {
					setText(event.target.value);
				}}
			/>
			{guarded ? <Guard dirty={text !== ""} /> : null}
			<button
				type="button"
				id="draft-navigate"
				onClick={() => {
					navigate("/pricing");
				}}
			>
				Pricing
			</button>
			<a href="#editor" id="editor">
				Editor
			</a>
			<button
				type="button"
				id="draft-fragment"
				onClick={() => {
					navigate("#editor");
				}}
			>
				Fragment
			</button>
			<button
				type="button"
				id="fetcher-subscribe"
				onClick={() => {
					fetcher.submit({ email: "a@example.com" }, { action: "/contact" });
				}}
			>
				Subscribe with a fetcher
			</button>
			<button
				type="button"
				id="draft-use-submit"
				onClick={() => {
					void submit({ email: "a@example.com" }, { method: "post", action: "/contact" }).then(
						() => {
							setNote("submit ended");
						},
					);
				}}
			>
				Subscribe with useSubmit
			</button>
			<p id="draft-note">{note}</p>
			<button
				type="button"
				id="draft-replace"
				onClick={() => {
					navigate("/contact", { replace: true });
				}}
			>
				Contact in place
			</button>
			<button
				type="button"
				id="draft-reload"
				onClick={() => {
					navigate("/draft", { replace: true });
				}}
			>
				Draft in place
			</button>
			<button
				type="button"
				id="drop-guard"
				onClick={() => {
					setGuarded(false);
				}}
			>
				Drop the guard
			</button>
		</>
	);
}
