"use client";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

/** Counts each run, so a check sees a refetch loop. Why a timer: a slow query suspends the page. */
async function load(): Promise<string> {
	const counter = globalThis as { liveCalls?: number };
	counter.liveCalls = (counter.liveCalls ?? 0) + 1;
	await new Promise((resolve) => setTimeout(resolve, 50));
	return "live data";
}

// Why no Suspense here or in the root layout: the router must work when the app adds none.
export default function Live(): ReactNode {
	const { data } = useSuspenseQuery({ queryKey: ["live"], queryFn: load });
	return <p id="live">{data}</p>;
}
