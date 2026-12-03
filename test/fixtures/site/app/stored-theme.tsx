"use client";
// A component that reads the stored theme with `useSyncExternalStore`, as mantle's `useAppliedTheme`
// does. The server has no storage, so its text can be wrong until React runs in the browser.
import { useSyncExternalStore } from "react";
import type { ReactNode } from "react";

function subscribe(onChange: () => void): () => void {
	addEventListener("storage", onChange);
	return () => {
		removeEventListener("storage", onChange);
	};
}

export function StoredTheme(): ReactNode {
	const theme = useSyncExternalStore(
		subscribe,
		() => localStorage.getItem("theme") ?? "system",
		() => "system",
	);
	return <p id="stored-theme">{theme}</p>;
}
