import { Button } from "@ngrok/mantle/button";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/ssr";
import type { ReactNode } from "react";

/** A prerendered page: the build writes its HTML, and a CDN can serve it. */
export default function Home(): ReactNode {
	return (
		<>
			<h1 className="text-3xl font-medium">Hello from ebi</h1>
			<p>
				This page is a server component. Its HTML comes from the build, and the browser gets no
				JavaScript for it. Edit <code>app/home.tsx</code> to change it.
			</p>
			<Button
				type="button"
				appearance="filled"
				intent="neutral"
				icon={<ArrowRightIcon />}
				iconPlacement="end"
				asChild
			>
				<a href="/contact">Get in touch</a>
			</Button>
		</>
	);
}
