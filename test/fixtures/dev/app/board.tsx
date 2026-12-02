import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";

async function hits(): Promise<{ hits: number }> {
	const response = await fetch("/api/hits");
	return (await response.json()) as { hits: number };
}

export default function Board(): ReactNode {
	const [count, setCount] = useState(0);
	const { data } = useQuery({ queryKey: ["hits"], queryFn: hits, staleTime: Infinity });
	return (
		<main>
			<h1 id="client-text">board v1</h1>
			<p id="hits">hits {data?.hits ?? "…"}</p>
			<button
				id="board-counter"
				type="button"
				onClick={() => {
					setCount(count + 1);
				}}
			>
				count {count}
			</button>
		</main>
	);
}
