// What `virtual:ebi/query` serves when TanStack Query is off: the parts the router uses, with no
// query-core. Why: a site with no route `prefetch` must not load about 8 KB gzip of Query it never runs.
import type { ReactNode } from "react";

import { EbiError } from "../core/errors.js";

function off(): never {
	throw new EbiError({ code: "EBI_QUERY_OFF" });
}

/** Stands in for TanStack's `QueryClient`. The router calls it only for a route that declares `prefetch`. */
export class QueryClient {
	public query = off;
	public setQueryData = off;
}

const client = new QueryClient();

/** Renders its children. There is no Query cache to provide. */
export function QueryClientProvider({
	children,
}: {
	client: QueryClient;
	children: ReactNode;
}): ReactNode {
	return children;
}

/** Gives the one stub client. */
export function createQueryClient(): QueryClient {
	return client;
}

export function useQueryClient(): QueryClient {
	return client;
}
