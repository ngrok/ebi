import type { ReactNode } from "react";

import { data } from "../../../../dist/server/index.js";
import { ViewVersionTools } from "./view-version-tools.tsx";

/** The page's version, which its action raises. */
const shared = globalThis as { ebiViewVersion?: { count: number } };
const version = (shared.ebiViewVersion ??= { count: 0 });

/** Writes the version into a cookie, which a resource route reads, as a session cookie can be. */
export function loader(): unknown {
	return data(
		{ count: version.count },
		{ headers: { "set-cookie": `view-version=${version.count}; Path=/` } },
	);
}

export function action(): unknown {
	version.count += 1;
	return { added: version.count };
}

export default function ViewVersion({ loaderData }: { loaderData: { count: number } }): ReactNode {
	return (
		<>
			<p id="vv-page">Page {loaderData.count}</p>
			<ViewVersionTools />
		</>
	);
}
