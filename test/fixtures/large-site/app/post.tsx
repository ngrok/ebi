import type { ReactNode } from "react";

export default function Post(): ReactNode {
	return (
		<article>
			<h1>A post</h1>
			<p>Each post renders the same text, so the bench measures what ebi adds to a document.</p>
		</article>
	);
}
