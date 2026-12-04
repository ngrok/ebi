"use client";
import type { ReactNode } from "react";

import { useNavigate, useRevalidator } from "../../../../dist/client/index.js";
import { useFetcher } from "../../../../dist/compat/react-router.js";

/** A fetcher that adds one, and a retry button, as login's email check polls. */
export function TallyTools(): ReactNode {
	const fetcher = useFetcher<{ added?: number; error?: string }>();
	const revalidator = useRevalidator();
	const navigate = useNavigate();
	return (
		<>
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
